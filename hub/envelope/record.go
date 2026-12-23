package envelope

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"math/big"
	"strings"
	"time"
)

// Records and sealed content (packages/core/src/seal.ts). The hub reads neither content nor keys: it
// checks that what it is given is signed by the device that sends it and is closed, and stores it.

// RecordContext comes before a record's payload in its signature.
const RecordContext = "aitrack-rec-v1."

// Types of record: signed statements without an expiry, which never make anybody do something.
const (
	RecordEnc    = "device.enc"
	RecordGrant  = "key.grant"
	RecordResult = "result"
)

// VerifyRecord returns the body of a record of this type signed by this key.
func VerifyRecord(e Envelope, jwk JWK, typ string, now time.Time) (json.RawMessage, error) {
	if err := e.Shape(); err != nil {
		return nil, errors.New("malformed record")
	}
	if id, err := DeviceID(jwk); err != nil || id != e.Kid {
		return nil, errors.New("key does not match its id")
	}
	pub, err := jwk.PublicKey()
	if err != nil {
		return nil, errors.New("key does not match its id")
	}
	sig, _ := b64url.DecodeString(e.Sig)
	digest := sha256.Sum256([]byte(RecordContext + e.Payload))
	if len(sig) != 64 || !ecdsa.Verify(pub, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		return nil, errors.New("bad signature")
	}
	raw, err := b64url.DecodeString(e.Payload)
	if err != nil {
		return nil, errors.New("malformed record")
	}
	var p struct {
		Typ  string          `json:"typ"`
		Iat  int64           `json:"iat"`
		Body json.RawMessage `json:"body"`
	}
	if err := json.Unmarshal(raw, &p); err != nil || p.Typ != typ {
		return nil, errors.New("not a " + typ + " record")
	}
	if p.Iat > now.Add(ClockSkew).UnixMilli() {
		return nil, errors.New("issued in the future")
	}
	if body := bytes.TrimSpace(p.Body); len(body) < 2 || body[0] != '{' {
		return nil, errors.New("malformed record")
	}
	return p.Body, nil
}

// SignRecord writes a record (tests).
func SignRecord(priv *ecdsa.PrivateKey, kid, typ string, body any, now time.Time) (Envelope, error) {
	raw, err := json.Marshal(map[string]any{"typ": typ, "iat": now.UnixMilli(), "body": body})
	if err != nil {
		return Envelope{}, err
	}
	payload := b64url.EncodeToString(raw)
	digest := sha256.Sum256([]byte(RecordContext + payload))
	r, s, err := ecdsa.Sign(rand.Reader, priv, digest[:])
	if err != nil {
		return Envelope{}, err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return Envelope{V: 1, Alg: "ES256", Kid: kid, Payload: payload, Sig: b64url.EncodeToString(sig)}, nil
}

func strict(raw []byte, into any) bool {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	return dec.Decode(into) == nil && !dec.More()
}

func isB64(s string) bool {
	_, err := b64url.DecodeString(s)
	return s != "" && err == nil
}

// SealedBy tells whether this is closed content written by this device, and nothing besides. It keeps
// a device that forgot to close its content from storing it in the clear.
func SealedBy(raw []byte, kid string) bool {
	var s struct {
		V   int    `json:"v"`
		Kid string `json:"kid"`
		Key string `json:"key"`
		N   string `json:"n"`
		C   string `json:"c"`
		Sig string `json:"sig"`
	}
	return strict(raw, &s) && s.V == 1 && s.Kid == kid && isB64(s.Key) && len(s.N) == 16 && isB64(s.N) && isB64(s.C) && len(s.Sig) == 86 && isB64(s.Sig)
}

// ClosedFile tells whether this has the shape of a closed file and nothing besides.
func ClosedFile(raw []byte) bool {
	var f struct {
		N string `json:"n"`
		C string `json:"c"`
	}
	return strict(raw, &f) && len(f.N) == 16 && isB64(f.N) && isB64(f.C)
}

// SealContext begins what is signed of closed content (packages/core/src/seal.ts).
const SealContext = "aitrack-seal-v1"

// VerifySealed tells whether this is closed content that this device signed for this place ("doc:board",
// "event:<oid>") of this project, and nothing besides.
func VerifySealed(raw []byte, kid string, jwk JWK, project, slot string) bool {
	if !SealedBy(raw, kid) {
		return false
	}
	var s struct{ Key, N, C, Sig string }
	if json.Unmarshal(raw, &s) != nil {
		return false
	}
	if id, err := DeviceID(jwk); err != nil || id != kid {
		return false
	}
	pub, err := jwk.PublicKey()
	if err != nil {
		return false
	}
	sig, _ := b64url.DecodeString(s.Sig)
	digest := sha256.Sum256([]byte(strings.Join([]string{SealContext, project, slot, kid, s.Key, s.N, s.C}, "\n")))
	return len(sig) == 64 && ecdsa.Verify(pub, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:]))
}

type box struct {
	Epk JWK    `json:"epk"`
	N   string `json:"n"`
	C   string `json:"c"`
}

func (b box) ok() bool { return b.Epk.Valid() && len(b.N) == 16 && isB64(b.N) && isB64(b.C) }

// Boxed tells whether a command's body is a closed box and nothing besides.
func Boxed(raw []byte) bool {
	var b struct {
		Box box `json:"box"`
	}
	return strict(raw, &b) && b.Box.ok()
}
