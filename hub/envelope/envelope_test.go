package envelope

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

type vectorCase struct {
	Name     string          `json:"name"`
	Aud      string          `json:"aud"`
	Types    []string        `json:"types"`
	Envelope json.RawMessage `json:"envelope"`
	Payload  json.RawMessage `json:"payload"`
	Now      int64           `json:"now"`
	Error    string          `json:"error"`
}

type vectors struct {
	Key struct {
		Public JWK    `json:"public"`
		Kid    string `json:"kid"`
	} `json:"key"`
	Other struct {
		Public JWK    `json:"public"`
		Kid    string `json:"kid"`
	} `json:"other"`
	Now     int64        `json:"now"`
	Valid   []vectorCase `json:"valid"`
	Invalid []vectorCase `json:"invalid"`
	Records struct {
		Valid   []recordCase `json:"valid"`
		Invalid []recordCase `json:"invalid"`
	} `json:"records"`
}

type recordCase struct {
	Name   string   `json:"name"`
	Record Envelope `json:"record"`
	Enc    JWK      `json:"enc"`
}

// What the hub does with an envelope in a request: one it cannot even take apart is malformed.
func (c vectorCase) verify(keyOf KeyOf, now int64) (*Payload, error) {
	var e Envelope
	if json.Unmarshal(c.Envelope, &e) != nil {
		return nil, errors.New("malformed envelope")
	}
	return Verify(e, keyOf, Options{Aud: c.Aud, Types: c.Types, Now: time.UnixMilli(now)})
}

func load(t *testing.T) vectors {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "protocol", "vectors", "envelope.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v vectors
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestVectors(t *testing.T) {
	v := load(t)
	keys := map[string]JWK{v.Key.Kid: v.Key.Public, v.Other.Kid: v.Other.Public}
	keyOf := func(kid string) (JWK, bool) { k, ok := keys[kid]; return k, ok }
	if id, _ := DeviceID(v.Key.Public); id != v.Key.Kid {
		t.Fatalf("device id %s, want %s", id, v.Key.Kid)
	}
	for _, c := range v.Valid {
		p, err := c.verify(keyOf, v.Now)
		if err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		var want, got map[string]any
		_ = json.Unmarshal(c.Payload, &want)
		raw, _ := json.Marshal(p)
		_ = json.Unmarshal(raw, &got)
		if !reflect.DeepEqual(want, got) {
			t.Fatalf("%s: payload %v, want %v", c.Name, got, want)
		}
	}
	for _, c := range v.Invalid {
		now := v.Now
		if c.Now != 0 {
			now = c.Now
		}
		if _, err := c.verify(keyOf, now); err == nil || err.Error() != c.Error {
			t.Errorf("%s: got %v, want %q", c.Name, err, c.Error)
		}
	}
	// As the hub reads the encryption key of a device that registers.
	enc := func(c recordCase) (JWK, bool) {
		var b struct {
			Enc JWK `json:"enc"`
		}
		body, err := VerifyRecord(c.Record, v.Key.Public, RecordEnc, time.UnixMilli(v.Now))
		return b.Enc, err == nil && json.Unmarshal(body, &b) == nil && b.Enc.Valid()
	}
	for _, c := range v.Records.Valid {
		if _, ok := enc(c); !ok {
			t.Errorf("record %s: refused", c.Name)
		}
	}
	for _, c := range v.Records.Invalid {
		if _, ok := enc(c); ok {
			t.Errorf("record %s: taken", c.Name)
		}
	}
}

func TestSignVerifyReplay(t *testing.T) {
	priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	jwk := FromPublicKey(&priv.PublicKey)
	kid, err := DeviceID(jwk)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	env, err := Sign(priv, kid, Payload{Typ: TypeCmd, Jti: RandomID(), Iat: now.UnixMilli(), Exp: now.Add(time.Minute).UnixMilli(), Aud: "d_target", Body: json.RawMessage(`{"project":"demo","action":"ping"}`)})
	if err != nil {
		t.Fatal(err)
	}
	seen := NewNonceCache(10)
	keyOf := func(k string) (JWK, bool) { return jwk, k == kid }
	if _, err := Verify(env, keyOf, Options{Aud: "d_target", Types: []string{TypeCmd}, Seen: seen}); err != nil {
		t.Fatal(err)
	}
	if _, err := Verify(env, keyOf, Options{Aud: "d_target", Types: []string{TypeCmd}, Seen: seen}); err == nil || err.Error() != "replayed" {
		t.Fatalf("replay: %v", err)
	}
	long, _ := Sign(priv, kid, Payload{Typ: TypeCmd, Jti: RandomID(), Iat: now.UnixMilli(), Exp: now.Add(10 * time.Minute).UnixMilli(), Aud: "d_target", Body: json.RawMessage(`{}`)})
	if _, err := Verify(long, keyOf, Options{Aud: "d_target", Types: []string{TypeCmd}}); err == nil || err.Error() != "validity too long" {
		t.Fatalf("long: %v", err)
	}
	notObject, _ := Sign(priv, kid, Payload{Typ: TypeCmd, Jti: RandomID(), Iat: now.UnixMilli(), Exp: now.Add(time.Minute).UnixMilli(), Aud: "d_target", Body: json.RawMessage(`[1]`)})
	if _, err := Verify(notObject, keyOf, Options{Aud: "d_target", Types: []string{TypeCmd}}); err == nil || err.Error() != "malformed payload" {
		t.Fatalf("body: %v", err)
	}
}

func TestPointMustBeOnCurve(t *testing.T) {
	bad := JWK{Kty: "EC", Crv: "P-256", X: b64url.EncodeToString(make([]byte, 32)), Y: b64url.EncodeToString(make([]byte, 32))}
	if bad.Valid() {
		t.Fatal("the zero point passed")
	}
	if _, err := DeviceID(bad); err == nil {
		t.Fatal("device id for an invalid key")
	}
}

func TestAKeyIsAsLongAsAKey(t *testing.T) {
	priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	good := FromPublicKey(&priv.PublicKey)
	if !good.Valid() {
		t.Fatal("a good key is refused")
	}
	for name, change := range map[string]func(*JWK){
		"line breaks before x":         func(j *JWK) { j.X = "\n\n" + j.X },
		"line breaks in y":             func(j *JWK) { j.Y = j.Y[:20] + "\r\n" + j.Y[20:] },
		"a line break for a character": func(j *JWK) { j.X = j.X[:42] + "\n" },
		"short x":                      func(j *JWK) { j.X = j.X[:42] },
		"padding":                      func(j *JWK) { j.Y += "=" },
	} {
		j := good
		change(&j)
		if j.Valid() {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestNonceCacheFull(t *testing.T) {
	c := NewNonceCache(2)
	if !c.Add("a", 100, 0) || !c.Add("b", 100, 0) {
		t.Fatal("add")
	}
	if c.Add("c", 100, 0) {
		t.Fatal("a full cache of live ids must refuse")
	}
	if !c.Add("c", 300, 200) {
		t.Fatal("expired ids make room")
	}
}

// The hub checks records made by TypeScript, and knows closed content and boxes by their shape.
func TestSealVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "protocol", "vectors", "seal.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Mac struct {
			Kid string `json:"kid"`
			JWK JWK    `json:"jwk"`
		} `json:"mac"`
		Phone struct {
			JWK JWK `json:"jwk"`
		} `json:"phone"`
		Record  Envelope        `json:"record"`
		Grant   Envelope        `json:"grant"`
		Status  Envelope        `json:"status"`
		Doc     json.RawMessage `json:"doc"`
		Command json.RawMessage `json:"command"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if _, err := VerifyRecord(v.Record, v.Mac.JWK, RecordEnc, now); err != nil {
		t.Fatalf("encryption key: %v", err)
	}
	if _, err := VerifyRecord(v.Grant, v.Mac.JWK, RecordGrant, now); err != nil {
		t.Fatalf("grant: %v", err)
	}
	if _, err := VerifyRecord(v.Status, v.Mac.JWK, RecordStatus, now); err != nil {
		t.Fatalf("status: %v", err)
	}
	if _, err := VerifyRecord(v.Status, v.Mac.JWK, RecordResult, now); err == nil {
		t.Fatal("a status is not a result")
	}
	if _, err := VerifyRecord(v.Grant, v.Mac.JWK, RecordEnc, now); err == nil {
		t.Fatal("a grant is not an encryption key")
	}
	if _, err := VerifyRecord(v.Record, v.Phone.JWK, RecordEnc, now); err == nil {
		t.Fatal("signed by another device")
	}
	if _, err := VerifyRecord(v.Record, v.Mac.JWK, RecordEnc, time.UnixMilli(1)); err == nil {
		t.Fatal("from the future")
	}
	if !SealedBy(v.Doc, v.Mac.Kid) || SealedBy(v.Doc, "d_AAAAAAAAAAAAAAAAAAAAAA") || SealedBy([]byte(`{"title":"plan"}`), v.Mac.Kid) {
		t.Fatal("closed content is known by its shape and its writer")
	}
	if !VerifySealed(v.Doc, v.Mac.Kid, v.Mac.JWK, "landing-page", "doc:board") {
		t.Fatal("content signed by TypeScript")
	}
	if VerifySealed(v.Doc, v.Mac.Kid, v.Mac.JWK, "landing-page", "doc:manager") || VerifySealed(v.Doc, v.Mac.Kid, v.Mac.JWK, "other", "doc:board") || VerifySealed(v.Doc, v.Mac.Kid, v.Phone.JWK, "landing-page", "doc:board") {
		t.Fatal("content is signed by its writer for one place")
	}
	if !Boxed([]byte(`{"box":`+string(v.Command)+`}`)) || Boxed([]byte(`{"box":`+string(v.Command)+`,"action":"ping"}`)) || Boxed([]byte(`{"action":"ping"}`)) {
		t.Fatal("a command is a box and nothing besides")
	}
}
