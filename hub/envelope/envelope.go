// Package envelope reads, checks and writes the signed envelopes of AI Tracking System
// (docs/cloud/protocol.md). It matches packages/core/src/cloud.ts; both are tested against
// protocol/vectors/envelope.json.
//
// ECDSA P-256 with SHA-256 (ES256). A signature is the raw 64 bytes r‖s, base64url, over the ASCII
// bytes of Context followed by the payload exactly as sent (base64url of its UTF-8 JSON).
package envelope

import (
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"regexp"
	"sync"
	"time"
)

const (
	// Context comes before the payload in every signature.
	Context = "aitrack-v1."
	// MaxValidity is the longest an envelope may be valid.
	MaxValidity = 5 * time.Minute
	// ClockSkew is how far ahead of this clock an issue time may be.
	ClockSkew = time.Minute
	// MaxPayloadChars is the largest payload accepted (base64url characters).
	MaxPayloadChars = 64 * 1024
)

// Types of envelope.
const (
	TypeAuth   = "auth"
	TypeCmd    = "command"
	TypeTrust  = "device.trust"
	TypeRevoke = "device.revoke"
	TypeRemove = "project.remove"
)

var types = map[string]bool{TypeAuth: true, TypeCmd: true, TypeTrust: true, TypeRevoke: true, TypeRemove: true, TypeVaultRelease: true, TypeVaultFill: true, TypeVaultUnlock: true, TypeVaultRead: true, TypeVaultRemove: true}

var (
	kidPattern = regexp.MustCompile(`^d_[A-Za-z0-9_-]{22}$`)
	b64url     = base64.RawURLEncoding
)

// JWK is a P-256 public key (RFC 7517), the public part only.
type JWK struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
}

// Envelope as sent.
type Envelope struct {
	V       int    `json:"v"`
	Alg     string `json:"alg"`
	Kid     string `json:"kid"`
	Payload string `json:"payload"`
	Sig     string `json:"sig"`
}

// Payload is what an envelope carries.
type Payload struct {
	Typ  string          `json:"typ"`
	Jti  string          `json:"jti"`
	Iat  int64           `json:"iat"`
	Exp  int64           `json:"exp"`
	Aud  string          `json:"aud"`
	Body json.RawMessage `json:"body"`
}

// point returns the uncompressed point 0x04‖x‖y, checked to be on the curve.
func (j JWK) point() ([]byte, error) {
	if j.Kty != "EC" || j.Crv != "P-256" {
		return nil, errors.New("not a P-256 key")
	}
	// Exactly as long as 32 bytes are: the decoder passes over line breaks, however many there are.
	if len(j.X) != 43 || len(j.Y) != 43 {
		return nil, errors.New("bad x or y")
	}
	x, err := decode(j.X)
	if err != nil || len(x) != 32 {
		return nil, errors.New("bad x")
	}
	y, err := decode(j.Y)
	if err != nil || len(y) != 32 {
		return nil, errors.New("bad y")
	}
	p := append(append([]byte{4}, x...), y...)
	// crypto/ecdh refuses points that are not on the curve.
	if _, err := ecdh.P256().NewPublicKey(p); err != nil {
		return nil, errors.New("not a point on P-256")
	}
	return p, nil
}

// Valid tells whether the key is a P-256 public key on the curve.
func (j JWK) Valid() bool {
	_, err := j.point()
	return err == nil
}

// PublicKey for crypto/ecdsa.
func (j JWK) PublicKey() (*ecdsa.PublicKey, error) {
	p, err := j.point()
	if err != nil {
		return nil, err
	}
	return &ecdsa.PublicKey{Curve: elliptic.P256(), X: new(big.Int).SetBytes(p[1:33]), Y: new(big.Int).SetBytes(p[33:])}, nil
}

// IsDeviceID tells whether this has the form of a device's id.
func IsDeviceID(s string) bool { return kidPattern.MatchString(s) }

// DeviceID is "d_" and 22 base64url characters of SHA-256 over the uncompressed point.
func DeviceID(j JWK) (string, error) {
	p, err := j.point()
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(p)
	return "d_" + b64url.EncodeToString(sum[:])[:22], nil
}

// FromPublicKey turns a crypto/ecdsa key into a JWK.
func FromPublicKey(k *ecdsa.PublicKey) JWK {
	x := make([]byte, 32)
	y := make([]byte, 32)
	k.X.FillBytes(x)
	k.Y.FillBytes(y)
	return JWK{Kty: "EC", Crv: "P-256", X: b64url.EncodeToString(x), Y: b64url.EncodeToString(y)}
}

// Shape checks the envelope's fields, nothing about its signature.
func (e Envelope) Shape() error {
	if e.V != 1 || e.Alg != "ES256" || !kidPattern.MatchString(e.Kid) {
		return errors.New("malformed envelope")
	}
	if e.Payload == "" || len(e.Payload) > MaxPayloadChars || len(e.Sig) != 86 {
		return errors.New("malformed envelope")
	}
	if _, err := decode(e.Payload); err != nil {
		return errors.New("malformed envelope")
	}
	if _, err := decode(e.Sig); err != nil {
		return errors.New("malformed envelope")
	}
	return nil
}

// Peek reads the payload without checking the signature: to route an envelope, never to act on it.
func (e Envelope) Peek() (*Payload, error) {
	malformed := errors.New("malformed payload")
	o, err := readPayload(e.Payload)
	if err != nil {
		return nil, malformed
	}
	p := Payload{}
	p.Typ, _ = o["typ"].(string)
	p.Jti, _ = o["jti"].(string)
	p.Aud, _ = o["aud"].(string)
	iat, issued := o["iat"].(int64)
	exp, expires := o["exp"].(int64)
	p.Iat, p.Exp = iat, exp
	body, ok := o["body"].(map[string]any)
	if !types[p.Typ] || !jtiPattern.MatchString(p.Jti) || p.Aud == "" || !issued || !expires || !ok || !fits(p.Typ, body) {
		return nil, malformed
	}
	if p.Body, err = json.Marshal(body); err != nil {
		return nil, malformed
	}
	return &p, nil
}

// Options for Verify.
type Options struct {
	// Aud is who this verifier is; "*" also passes when AllowBroadcast.
	Aud            string
	Types          []string
	Now            time.Time
	AllowBroadcast bool
	// Seen refuses a replay and remembers what passed.
	Seen *NonceCache
}

// KeyOf finds a trusted key by its id.
type KeyOf func(kid string) (JWK, bool)

// Verify checks shape, signer, signature, type, audience, times and replay, in that order.
func Verify(e Envelope, keyOf KeyOf, o Options) (*Payload, error) {
	now := o.Now
	if now.IsZero() {
		now = time.Now()
	}
	if err := e.Shape(); err != nil {
		return nil, err
	}
	jwk, ok := keyOf(e.Kid)
	if !ok {
		return nil, errors.New("unknown or untrusted key")
	}
	if id, err := DeviceID(jwk); err != nil || id != e.Kid {
		return nil, errors.New("key does not match its id")
	}
	pub, err := jwk.PublicKey()
	if err != nil {
		return nil, errors.New("key does not match its id")
	}
	sig, _ := decode(e.Sig)
	digest := sha256.Sum256([]byte(Context + e.Payload))
	if len(sig) != 64 || !ecdsa.Verify(pub, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		return nil, errors.New("bad signature")
	}
	p, err := e.Peek()
	if err != nil {
		return nil, err
	}
	allowed := false
	for _, t := range o.Types {
		if t == p.Typ {
			allowed = true
		}
	}
	if !allowed {
		return nil, fmt.Errorf("unexpected type %s", p.Typ)
	}
	if p.Aud != o.Aud && !(o.AllowBroadcast && p.Aud == "*") {
		return nil, errors.New("not for this device")
	}
	ms := now.UnixMilli()
	if p.Exp < ms {
		return nil, errors.New("expired")
	}
	if p.Iat > ms+ClockSkew.Milliseconds() {
		return nil, errors.New("issued in the future")
	}
	if p.Exp <= p.Iat || p.Exp-p.Iat > MaxValidity.Milliseconds() {
		return nil, errors.New("validity too long")
	}
	if o.Seen != nil && !o.Seen.Add(p.Jti, p.Exp, ms) {
		return nil, errors.New("replayed")
	}
	return p, nil
}

// Sign writes an envelope (for Go clients and tests).
func Sign(priv *ecdsa.PrivateKey, kid string, p Payload) (Envelope, error) {
	raw, err := json.Marshal(p)
	if err != nil {
		return Envelope{}, err
	}
	payload := b64url.EncodeToString(raw)
	digest := sha256.Sum256([]byte(Context + payload))
	r, s, err := ecdsa.Sign(rand.Reader, priv, digest[:])
	if err != nil {
		return Envelope{}, err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return Envelope{V: 1, Alg: "ES256", Kid: kid, Payload: payload, Sig: b64url.EncodeToString(sig)}, nil
}

// RandomID is 16 random bytes, base64url.
func RandomID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b64url.EncodeToString(b)
}

// NonceCache keeps the ids of accepted envelopes until they expire.
type NonceCache struct {
	mu   sync.Mutex
	seen map[string]int64
	max  int
}

// NewNonceCache holds at most max ids (expired ones are dropped first).
func NewNonceCache(max int) *NonceCache {
	return &NonceCache{seen: map[string]int64{}, max: max}
}

// Add remembers jti until exp (epoch ms); false if it was already there and not expired.
func (c *NonceCache) Add(jti string, exp, now int64) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if until, ok := c.seen[jti]; ok && until >= now {
		return false
	}
	if len(c.seen) >= c.max {
		for k, until := range c.seen {
			if until < now {
				delete(c.seen, k)
			}
		}
		if len(c.seen) >= c.max {
			// Full of live ids: refuse rather than forget one that could then be replayed.
			return false
		}
	}
	c.seen[jti] = exp
	return true
}
