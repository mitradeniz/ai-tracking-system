package server

import (
	"bufio"
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

const hubID = "hub.test"

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

type hub struct {
	t     *testing.T
	srv   *Server
	http  *httptest.Server
	dir   string
	clock *clock
}

func newHub(t *testing.T, dir string, c *clock) *hub {
	return newHubWith(t, dir, c, 1000)
}

func newHubWith(t *testing.T, dir string, c *clock, openLimit int) *hub {
	t.Helper()
	if c == nil {
		c = &clock{t: time.Now()}
	}
	deviceLimit := 0
	if openLimit > 0 {
		deviceLimit = 100000
	}
	srv, err := New(Config{DataDir: dir, HubID: hubID, SetupCode: "SETUPCODE123", OpenLimit: openLimit, DeviceLimit: deviceLimit, Logger: log.New(io.Discard, "", 0), Now: c.now})
	if err != nil {
		t.Fatal(err)
	}
	h := &hub{t: t, srv: srv, http: httptest.NewServer(srv.Handler()), dir: dir, clock: c}
	t.Cleanup(func() { h.http.CloseClientConnections(); h.http.Close(); srv.Close() })
	return h
}

type device struct {
	h     *hub
	priv  *ecdsa.PrivateKey
	jwk   envelope.JWK
	kid   string
	token string
}

func (h *hub) newDevice() *device {
	priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	jwk := envelope.FromPublicKey(&priv.PublicKey)
	kid, _ := envelope.DeviceID(jwk)
	return &device{h: h, priv: priv, jwk: jwk, kid: kid}
}

func (h *hub) call(method, path, token string, body any) (int, map[string]any) {
	h.t.Helper()
	var r io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		r = bytes.NewReader(raw)
	}
	req, _ := http.NewRequest(method, h.http.URL+path, r)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func (d *device) sign(typ, aud string, body any, ttl time.Duration) envelope.Envelope {
	raw, _ := json.Marshal(body)
	now := d.h.clock.now()
	env, err := envelope.Sign(d.priv, d.kid, envelope.Payload{Typ: typ, Jti: envelope.RandomID(), Iat: now.UnixMilli(), Exp: now.Add(ttl).UnixMilli(), Aud: aud, Body: raw})
	if err != nil {
		d.h.t.Fatal(err)
	}
	return env
}

func (d *device) register(kind, setup string) (int, map[string]any) {
	return d.h.call("POST", "/v1/devices", "", map[string]any{"name": "dev " + d.kid[:6], "kind": kind, "jwk": d.jwk, "enc": d.encRecord(), "setupCode": setup})
}

// encRecord: "this is my encryption key" (a key of its own; here any will do), signed by the device.
func (d *device) encRecord() envelope.Envelope {
	priv, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	return d.record(envelope.RecordEnc, map[string]any{"enc": envelope.FromPublicKey(&priv.PublicKey)})
}

func (d *device) record(typ string, body any) envelope.Envelope {
	e, err := envelope.SignRecord(d.priv, d.kid, typ, body, d.h.clock.now())
	if err != nil {
		d.h.t.Fatal(err)
	}
	return e
}

// sealed: closed content by this device, as the hub sees it (it cannot open it, nor can this test).
func (d *device) sealed(project, slot, cipher string) map[string]any {
	const key = "a2V5LWlk"
	nonce := make([]byte, 12) // a new one each time, as the devices do
	_, _ = rand.Read(nonce)
	n := base64.RawURLEncoding.EncodeToString(nonce)
	digest := sha256.Sum256([]byte(strings.Join([]string{envelope.SealContext, project, slot, d.kid, key, n, cipher}, "\n")))
	r, s, err := ecdsa.Sign(rand.Reader, d.priv, digest[:])
	if err != nil {
		d.h.t.Fatal(err)
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return map[string]any{"v": 1, "kid": d.kid, "key": key, "n": n, "c": cipher, "sig": base64.RawURLEncoding.EncodeToString(sig)}
}

// box: what a command holds, closed for its target.
func (d *device) box() map[string]any {
	return map[string]any{"box": map[string]any{"epk": d.jwk, "n": "AAAAAAAAAAAAAAAA", "c": "Y2xvc2Vk"}}
}

func (d *device) result(jti string) map[string]any {
	return map[string]any{"record": d.record(envelope.RecordResult, map[string]any{"cmd": jti, "box": d.box()["box"]})}
}

func (d *device) login() {
	d.h.t.Helper()
	status, ch := d.h.call("POST", "/v1/auth/challenge", "", map[string]any{"kid": d.kid})
	if status != 200 {
		d.h.t.Fatalf("challenge: %d %v", status, ch)
	}
	env := d.sign(envelope.TypeAuth, hubID, map[string]any{"challenge": ch["challenge"]}, 30*time.Second)
	status, s := d.h.call("POST", "/v1/auth/session", "", map[string]any{"envelope": env})
	if status != 200 {
		d.h.t.Fatalf("session: %d %v", status, s)
	}
	d.token = s["token"].(string)
}

func (d *device) approve(other *device, kind string) (int, map[string]any) {
	env := d.sign(envelope.TypeTrust, "*", map[string]any{"device": map[string]any{"kid": other.kid, "name": "approved", "kind": kind, "jwk": other.jwk}}, time.Minute)
	return d.h.call("POST", "/v1/devices/approve", d.token, map[string]any{"envelope": env})
}

// owner and node: the owner registered with the setup code, the node approved by it; both signed in.
func pair(t *testing.T, h *hub) (*device, *device) {
	owner := h.newDevice()
	if status, out := owner.register("node", "SETUPCODE123"); status != 201 || out["state"] != Active {
		t.Fatalf("owner: %d %v", status, out)
	}
	owner.login()
	node := h.newDevice()
	status, out := node.register("node", "")
	if status != 202 || out["state"] != Pending || out["pairUntil"] == nil {
		t.Fatalf("node: %d %v", status, out)
	}
	if status, out := owner.approve(node, "node"); status != 200 {
		t.Fatalf("approve: %d %v", status, out)
	}
	node.login()
	return owner, node
}

type sse struct {
	res    *http.Response
	events chan [2]string
}

func (d *device) stream(query string) *sse {
	d.h.t.Helper()
	return d.streamOver(http.DefaultClient, query)
}

func (d *device) streamOver(client *http.Client, query string) *sse {
	d.h.t.Helper()
	req, _ := http.NewRequest("GET", d.h.http.URL+"/v1/stream"+query, nil)
	req.Header.Set("Authorization", "Bearer "+d.token)
	res, err := client.Do(req)
	if err != nil || res.StatusCode != 200 {
		d.h.t.Fatalf("stream: %v %v", err, res)
	}
	s := &sse{res: res, events: make(chan [2]string, 100)}
	go func() {
		sc := bufio.NewScanner(res.Body)
		sc.Buffer(make([]byte, 1<<20), 1<<20)
		name := ""
		for sc.Scan() {
			line := sc.Text()
			switch {
			case strings.HasPrefix(line, "event: "):
				name = line[7:]
			case strings.HasPrefix(line, "data: "):
				s.events <- [2]string{name, line[6:]}
			}
		}
		close(s.events)
	}()
	d.h.t.Cleanup(func() { res.Body.Close() })
	return s
}

func (s *sse) next(t *testing.T, name string) map[string]any {
	t.Helper()
	timeout := time.After(3 * time.Second)
	for {
		select {
		case e, ok := <-s.events:
			if !ok {
				t.Fatalf("stream closed waiting for %s", name)
			}
			if e[0] == name {
				var out map[string]any
				_ = json.Unmarshal([]byte(e[1]), &out)
				return out
			}
		case <-timeout:
			t.Fatalf("no %s event", name)
		}
	}
}

func TestSetupPairingAndSignIn(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	if raw, _ := os.ReadFile(filepath.Join(h.dir, "setup-code")); strings.TrimSpace(string(raw)) != "SETUPCODE123" {
		t.Fatalf("setup code file: %q", raw)
	}
	stranger := h.newDevice()
	if status, _ := stranger.register("app", "WRONGCODE"); status != 403 {
		t.Fatalf("wrong setup code: %d", status)
	}
	// A phone could approve nobody after it: it is not the first, and the code still works.
	if status, _ := stranger.register("app", "SETUPCODE123"); status != 409 {
		t.Fatalf("a phone as the first device: %d", status)
	}
	owner, node := pair(t, h)
	if _, err := os.Stat(filepath.Join(h.dir, "setup-code")); !os.IsNotExist(err) {
		t.Fatal("the setup code is removed once used")
	}
	// The setup code works once.
	late := h.newDevice()
	if status, _ := late.register("app", "SETUPCODE123"); status != 403 {
		t.Fatalf("used setup code: %d", status)
	}
	// A pending device cannot sign in.
	if status, _ := h.call("POST", "/v1/auth/challenge", "", map[string]any{"kid": late.kid}); status != 403 {
		t.Fatalf("pending challenge: %d", status)
	}
	// An approval must sign the very key that registered.
	other := h.newDevice()
	other.register("app", "")
	forged := owner.sign(envelope.TypeTrust, "*", map[string]any{"device": map[string]any{"kid": other.kid, "name": "x", "kind": "app", "jwk": late.jwk}}, time.Minute)
	if status, out := h.call("POST", "/v1/devices/approve", owner.token, map[string]any{"envelope": forged}); status != 400 || out["error"] != "malformed payload" {
		t.Fatalf("approval with another key: %d %v", status, out)
	}
	// Nor another kind than it registered.
	differs := owner.sign(envelope.TypeTrust, "*", map[string]any{"device": map[string]any{"kid": other.kid, "name": "x", "kind": "node", "jwk": other.jwk}}, time.Minute)
	if status, out := h.call("POST", "/v1/devices/approve", owner.token, map[string]any{"envelope": differs}); status != 409 {
		t.Fatalf("approval as a computer: %d %v", status, out)
	}
	// Only with one's own key: the node cannot pass off the owner's envelope.
	env := owner.sign(envelope.TypeTrust, "*", map[string]any{"device": map[string]any{"kid": other.kid, "name": "x", "kind": "app", "jwk": other.jwk}}, time.Minute)
	if status, _ := h.call("POST", "/v1/devices/approve", node.token, map[string]any{"envelope": env}); status != 403 {
		t.Fatalf("someone else's envelope: %d", status)
	}
	// A replayed sign-in is refused.
	_, ch := h.call("POST", "/v1/auth/challenge", "", map[string]any{"kid": node.kid})
	auth := node.sign(envelope.TypeAuth, hubID, map[string]any{"challenge": ch["challenge"]}, 30*time.Second)
	if status, _ := h.call("POST", "/v1/auth/session", "", map[string]any{"envelope": auth}); status != 200 {
		t.Fatalf("sign in: %d", status)
	}
	if status, out := h.call("POST", "/v1/auth/session", "", map[string]any{"envelope": auth}); status != 401 || out["error"] != "replayed" {
		t.Fatalf("replay: %d %v", status, out)
	}
	// For another hub: refused.
	_, ch = h.call("POST", "/v1/auth/challenge", "", map[string]any{"kid": node.kid})
	wrong := node.sign(envelope.TypeAuth, "other.hub", map[string]any{"challenge": ch["challenge"]}, 30*time.Second)
	if status, out := h.call("POST", "/v1/auth/session", "", map[string]any{"envelope": wrong}); status != 401 || out["error"] != "not for this device" {
		t.Fatalf("other hub: %d %v", status, out)
	}
	if status, _ := h.call("GET", "/v1/devices", "nonsense", nil); status != 401 {
		t.Fatalf("bad token: %d", status)
	}
	status, list := h.call("GET", "/v1/devices", owner.token, nil)
	if status != 200 || len(list["devices"].([]any)) != 3 {
		t.Fatalf("devices: %d %v", status, list)
	}
	// Audit: who did what, never a token or the setup code.
	raw, _ := os.ReadFile(filepath.Join(h.dir, "audit.jsonl"))
	if strings.Contains(string(raw), owner.token) || strings.Contains(string(raw), "SETUPCODE123") || !strings.Contains(string(raw), "approved a device") {
		t.Fatalf("audit: %s", raw)
	}
}

func TestRevoke(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	// The last active device cannot be revoked; the node can be, and its session ends.
	env := owner.sign(envelope.TypeRevoke, "*", map[string]any{"kid": node.kid}, time.Minute)
	stream := owner.stream("")
	if status, out := h.call("POST", "/v1/devices/revoke", owner.token, map[string]any{"envelope": env}); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	if got := stream.next(t, "device"); got["kid"] != node.kid || got["state"] != Revoked || got["envelope"] == nil {
		t.Fatalf("broadcast: %v", got)
	}
	if status, _ := h.call("GET", "/v1/devices", node.token, nil); status != 401 {
		t.Fatalf("revoked session: %d", status)
	}
	if status, _ := node.register("node", ""); status != 403 {
		t.Fatalf("revoked key registers again: %d", status)
	}
	self := owner.sign(envelope.TypeRevoke, "*", map[string]any{"kid": owner.kid}, time.Minute)
	if status, _ := h.call("POST", "/v1/devices/revoke", owner.token, map[string]any{"envelope": self}); status != 409 {
		t.Fatalf("last device: %d", status)
	}
}

// A phone whose key does not ask for the person may be in anybody's hands: it changes no device but itself.
// What the hub refuses here every computer refuses too, so nothing is left half done on the hub.
func TestOnlyComputersAndStrongKeysChangeOtherDevices(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, mac := pair(t, h)
	join := func(strong bool) *device {
		d := h.newDevice()
		h.call("POST", "/v1/devices", "", map[string]any{"name": "phone", "kind": "app", "jwk": d.jwk, "enc": d.encRecord(), "strong": strong})
		return d
	}
	approve := func(by, d *device, strong bool) int {
		env := by.sign(envelope.TypeTrust, "*", map[string]any{"device": map[string]any{"kid": d.kid, "name": "phone", "kind": "app", "jwk": d.jwk, "strong": strong}}, time.Minute)
		status, _ := h.call("POST", "/v1/devices/approve", by.token, map[string]any{"envelope": env})
		return status
	}
	revoke := func(by, d *device) int {
		status, _ := h.call("POST", "/v1/devices/revoke", by.token, map[string]any{"envelope": by.sign(envelope.TypeRevoke, "*", map[string]any{"kid": d.kid}, time.Minute)})
		return status
	}
	state := func(d *device) string {
		got, _ := h.srv.store.Device(d.kid)
		return got.State
	}
	weak, finger, other := join(false), join(true), join(false)
	if approve(owner, weak, false) != 200 || approve(owner, finger, true) != 200 {
		t.Fatal("a computer approves phones")
	}
	weak.login()
	finger.login()

	stream := owner.stream("")
	if a, b := approve(weak, other, false), revoke(weak, mac); a != 403 || b != 403 {
		t.Fatalf("a phone without a strong key: approve %d, revoke %d", a, b)
	}
	if state(other) != Pending || state(mac) != Active {
		t.Fatalf("something was done all the same: %s %s", state(other), state(mac))
	}
	if d, _ := h.srv.store.Device(mac.kid); d.Revocation != nil {
		t.Fatal("the refused envelope was kept, and would be passed on")
	}
	if status, _ := h.call("GET", "/v1/devices", mac.token, nil); status != 200 {
		t.Fatalf("the computer's session ended: %d", status)
	}
	// With a strong key both are done; the first thing the others hear is that, not what was refused.
	if status := approve(finger, other, false); status != 200 {
		t.Fatalf("a strong key approves: %d", status)
	}
	if got := stream.next(t, "device"); got["kid"] != other.kid || got["state"] != Active {
		t.Fatalf("broadcast: %v", got)
	}
	if status := revoke(finger, mac); status != 200 || state(mac) != Revoked {
		t.Fatalf("a strong key revokes: %d", status)
	}
	// Out by itself, and taken out by a computer (a lost phone).
	if status := revoke(weak, weak); status != 200 || state(weak) != Revoked {
		t.Fatalf("a phone takes itself out: %d", status)
	}
	if status := revoke(owner, finger); status != 200 || state(finger) != Revoked {
		t.Fatalf("a computer takes a phone out: %d", status)
	}
	// Only a phone would be left, and nobody could approve a computer any more.
	if status := revoke(owner, owner); status != 409 || state(owner) != Active {
		t.Fatalf("the last one that can approve: %d", status)
	}
	raw, _ := os.ReadFile(filepath.Join(h.dir, "audit.jsonl"))
	if !strings.Contains(string(raw), "approval refused") || !strings.Contains(string(raw), "revocation refused") {
		t.Fatal("a refused try is written down")
	}
}

func TestEventsDocsAndRestart(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	owner, node := pair(t, h)
	if status, _ := h.call("PUT", "/v1/projects/landing-page", owner.token, map[string]any{"name": "Landing page"}); status != 201 {
		t.Fatalf("project: %d", status)
	}
	if status, _ := h.call("PUT", "/v1/projects/Bad_Id", owner.token, map[string]any{"name": "x"}); status != 400 {
		t.Fatalf("bad id: %d", status)
	}
	stream := owner.stream("?projects=landing-page")
	batch := []map[string]any{{"oid": "e1", "event": node.sealed("landing-page", "event:e1", "b25l")}, {"oid": "e2", "event": node.sealed("landing-page", "event:e2", "dHdv")}}
	status, out := h.call("POST", "/v1/projects/landing-page/events", node.token, map[string]any{"events": batch})
	if status != 200 || out["accepted"].(float64) != 2 || out["last"].(float64) != 2 {
		t.Fatalf("events: %d %v", status, out)
	}
	if got := stream.next(t, "event"); got["seq"].(float64) != 1 || got["origin"] != node.kid {
		t.Fatalf("live event: %v", got)
	}
	// Sent again (a retry): not saved twice.
	_, out = h.call("POST", "/v1/projects/landing-page/events", node.token, map[string]any{"events": batch})
	if out["accepted"].(float64) != 0 || out["last"].(float64) != 2 {
		t.Fatalf("retry: %v", out)
	}
	if status, _ := h.call("POST", "/v1/projects/landing-page/events", node.token, map[string]any{"events": []map[string]any{{"oid": "x", "event": []int{1}}}}); status != 400 {
		t.Fatalf("not an object: %d", status)
	}
	// In the clear, or under another device's name: refused.
	for name, e := range map[string]any{"clear": map[string]any{"type": "done", "task": "T-01"}, "another's": owner.sealed("landing-page", "event:x", "b25l"), "with more": map[string]any{"v": 1, "kid": node.kid, "key": "a2V5LWlk", "n": "AAAAAAAAAAAAAAAA", "c": "b25l", "sig": strings.Repeat("A", 86), "title": "x"}} {
		if status, _ := h.call("POST", "/v1/projects/landing-page/events", node.token, map[string]any{"events": []map[string]any{{"oid": "x", "event": e}}}); status != 400 {
			t.Fatalf("%s event: %d", name, status)
		}
		if status, _ := h.call("PUT", "/v1/projects/landing-page/docs/plan", node.token, map[string]any{"base": 0, "body": e}); status != 400 {
			t.Fatalf("%s document: %d", name, status)
		}
	}
	if status, _ := h.call("POST", "/v1/projects/nope/events", node.token, map[string]any{"events": []map[string]any{{"oid": "e1", "event": node.sealed("nope", "event:e1", "b25l")}}}); status != 404 {
		t.Fatalf("unknown project: %d", status)
	}
	_, got := h.call("GET", "/v1/projects/landing-page/events?after=1", owner.token, nil)
	if evs := got["events"].([]any); len(evs) != 1 || evs[0].(map[string]any)["oid"] != "e2" {
		t.Fatalf("after: %v", got)
	}
	// Documents: a write on an old revision is refused.
	if status, out := h.call("PUT", "/v1/projects/landing-page/docs/plan", owner.token, map[string]any{"base": 0, "body": owner.sealed("landing-page", "doc:plan", "cGxhbg")}); status != 200 || out["rev"].(float64) != 1 {
		t.Fatalf("doc: %d %v", status, out)
	}
	if status, out := h.call("PUT", "/v1/projects/landing-page/docs/plan", node.token, map[string]any{"base": 0, "body": node.sealed("landing-page", "doc:plan", "cGxhbg")}); status != 409 || out["rev"].(float64) != 1 {
		t.Fatalf("conflict: %d %v", status, out)
	}
	h.call("PUT", "/v1/projects/landing-page/docs/plan", node.token, map[string]any{"base": 1, "body": node.sealed("landing-page", "doc:plan", "cGxhbjI")})
	if got := stream.next(t, "doc"); got["name"] != "plan" {
		t.Fatalf("doc event: %v", got)
	}
	_, hist := h.call("GET", "/v1/projects/landing-page/docs/plan/history", owner.token, nil)
	if revs := hist["revisions"].([]any); len(revs) != 2 || revs[0].(map[string]any)["rev"].(float64) != 2 {
		t.Fatalf("history: %v", hist)
	}

	// A restart keeps everything; a line cut short by a crash is dropped.
	h.http.CloseClientConnections()
	h.http.Close()
	h.srv.Close()
	f, _ := os.OpenFile(filepath.Join(dir, "events", "landing-page.jsonl"), os.O_APPEND|os.O_WRONLY, 0o600)
	_, _ = f.WriteString(`{"seq":3,"at":1,"orig`)
	_ = f.Close()
	h2 := newHub(t, dir, nil)
	if _, err := os.Stat(filepath.Join(dir, "setup-code")); !os.IsNotExist(err) {
		t.Fatal("no new setup code once a device is active")
	}
	owner.h, node.h = h2, h2
	owner.login()
	_, got = h2.call("GET", "/v1/projects/landing-page/events", owner.token, nil)
	if got["last"].(float64) != 2 {
		t.Fatalf("after restart: %v", got)
	}
	_, out = h2.call("POST", "/v1/projects/landing-page/events", owner.token, map[string]any{"events": []map[string]any{{"oid": "e3", "event": owner.sealed("landing-page", "event:e3", "bm90ZQ")}}})
	if out["last"].(float64) != 3 {
		t.Fatalf("append after restart: %v", out)
	}
	_, doc := h2.call("GET", "/v1/projects/landing-page/docs/plan", owner.token, nil)
	if doc["rev"].(float64) != 2 {
		t.Fatalf("doc after restart: %v", doc)
	}
	// A stream with a cursor gets what it missed first.
	replay := owner.stream("?after=landing-page:1")
	if got := replay.next(t, "event"); got["seq"].(float64) != 2 {
		t.Fatalf("replay: %v", got)
	}
}

func TestCommandsGoOnlyThroughSignatures(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	nodeStream := node.stream("")
	ownerStream := owner.stream("")
	cmd := owner.sign(envelope.TypeCmd, node.kid, owner.box(), time.Minute)
	status, out := h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": cmd})
	if status != 202 || out["delivered"] != true {
		t.Fatalf("command: %d %v", status, out)
	}
	got := nodeStream.next(t, "command")
	raw, _ := json.Marshal(got["envelope"])
	var env envelope.Envelope
	_ = json.Unmarshal(raw, &env)
	if env != cmd {
		t.Fatal("the command arrives as it was signed")
	}
	jti, _ := env.Peek()
	// Only the target answers it, once; its sender hears.
	if status, _ := h.call("POST", "/v1/commands/"+jti.Jti+"/result", owner.token, owner.result(jti.Jti)); status != 404 {
		t.Fatalf("result from the sender: %d", status)
	}
	// Not signed by it, or about another command: refused.
	for name, body := range map[string]any{"unsigned": map[string]any{"ok": true}, "another's": owner.result(jti.Jti), "another command's": node.result("some-other-command")} {
		if status, _ := h.call("POST", "/v1/commands/"+jti.Jti+"/result", node.token, body); status != 400 {
			t.Fatalf("%s result: %d", name, status)
		}
	}
	answer := node.result(jti.Jti)
	if status, _ := h.call("POST", "/v1/commands/"+jti.Jti+"/result", node.token, answer); status != 200 {
		t.Fatalf("result: %d", status)
	}
	if res := ownerStream.next(t, "result"); res["record"].(map[string]any)["payload"] != answer["record"].(envelope.Envelope).Payload || res["from"] != node.kid {
		t.Fatalf("result event: %v", res)
	}
	if status, _ := h.call("POST", "/v1/commands/"+jti.Jti+"/result", node.token, node.result(jti.Jti)); status != 409 {
		t.Fatalf("second result: %d", status)
	}
	// The same envelope again, someone else's envelope, a bad signature, an expired one: refused.
	if status, out := h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": cmd}); status != 400 || out["error"] != "replayed" {
		t.Fatalf("replay: %d %v", status, out)
	}
	other := owner.sign(envelope.TypeCmd, node.kid, owner.box(), time.Minute)
	if status, _ := h.call("POST", "/v1/commands", node.token, map[string]any{"envelope": other}); status != 403 {
		t.Fatalf("someone else's: %d", status)
	}
	bad := owner.sign(envelope.TypeCmd, node.kid, owner.box(), time.Minute)
	if first := bad.Sig[0]; first == 'A' {
		bad.Sig = "B" + bad.Sig[1:]
	} else {
		bad.Sig = "A" + bad.Sig[1:]
	}
	if status, out := h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": bad}); status != 400 || out["error"] != "bad signature" {
		t.Fatalf("bad signature: %d %v", status, out)
	}
	// A command the hub could read is not carried.
	open := owner.sign(envelope.TypeCmd, node.kid, map[string]any{"project": "p", "action": "manager.message", "args": map[string]any{"text": "secret"}}, time.Minute)
	if status, _ := h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": open}); status != 400 {
		t.Fatalf("a command in the clear: %d", status)
	}
	toStranger := owner.sign(envelope.TypeCmd, "d_AAAAAAAAAAAAAAAAAAAAAA", owner.box(), time.Minute)
	if status, _ := h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": toStranger}); status != 404 {
		t.Fatalf("unknown target: %d", status)
	}
	// Sent while the node is away: delivered when it comes back, unless it expired.
	nodeStream.res.Body.Close()
	time.Sleep(50 * time.Millisecond)
	later := owner.sign(envelope.TypeCmd, node.kid, owner.box(), time.Minute)
	h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": later})
	soon := owner.sign(envelope.TypeCmd, node.kid, owner.box(), 2*time.Second)
	h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": soon})
	h.clock.add(5 * time.Second)
	back := node.stream("")
	got = back.next(t, "command")
	raw, _ = json.Marshal(got["envelope"])
	_ = json.Unmarshal(raw, &env)
	if env != later {
		t.Fatal("the command still valid is delivered")
	}
	select {
	case e := <-back.events:
		if e[0] == "command" {
			t.Fatal("an expired command was delivered")
		}
	case <-time.After(200 * time.Millisecond):
	}
}

func TestLeases(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "Demo"})
	status, l := h.call("POST", "/v1/projects/demo/leases/lead", node.token, map[string]any{"ttlMs": 30000})
	if status != 200 || l["holder"] != node.kid || l["epoch"].(float64) != 1 {
		t.Fatalf("take: %d %v", status, l)
	}
	if status, l := h.call("POST", "/v1/projects/demo/leases/lead", owner.token, map[string]any{"ttlMs": 30000}); status != 409 || l["holder"] != node.kid {
		t.Fatalf("held: %d %v", status, l)
	}
	// Renewing keeps the epoch; once it lapses another takes it with a new epoch.
	if _, l := h.call("POST", "/v1/projects/demo/leases/lead", node.token, map[string]any{"ttlMs": 30000}); l["epoch"].(float64) != 1 {
		t.Fatalf("renew: %v", l)
	}
	h.clock.add(31 * time.Second)
	if _, l := h.call("GET", "/v1/projects/demo/leases/lead", owner.token, nil); l["holder"] != nil {
		t.Fatalf("lapsed: %v", l)
	}
	if status, l := h.call("POST", "/v1/projects/demo/leases/lead", owner.token, map[string]any{"ttlMs": 30000}); status != 200 || l["epoch"].(float64) != 2 {
		t.Fatalf("taken over: %d %v", status, l)
	}
	if status, _ := h.call("DELETE", "/v1/projects/demo/leases/lead", node.token, nil); status != 409 {
		t.Fatalf("release by another: %d", status)
	}
	if status, _ := h.call("POST", "/v1/projects/demo/leases/lead", owner.token, map[string]any{"ttlMs": 600000}); status != 400 {
		t.Fatalf("too long: %d", status)
	}
}

func TestLimits(t *testing.T) {
	h := newHubWith(t, t.TempDir(), nil, 0)
	owner, _ := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "Demo"})
	big := strings.Repeat("eHh4", 40<<10)
	if status, _ := h.call("POST", "/v1/projects/demo/events", owner.token, map[string]any{"events": []map[string]any{{"oid": "1", "event": owner.sealed("demo", "event:1", big)}}}); status != 400 {
		t.Fatalf("event too big: %d", status)
	}
	huge := strings.Repeat("x", 2<<20)
	if status, _ := h.call("POST", "/v1/devices", "", map[string]any{"name": huge}); status != 413 && status != 429 {
		t.Fatalf("request too big: %d", status)
	}
	// Anyone may register: at most a burst, then 429.
	got429 := false
	for i := 0; i < 40; i++ {
		if status, _ := h.newDevice().register("app", ""); status == 429 {
			got429 = true
			break
		}
	}
	if !got429 {
		t.Fatal("no rate limit on registration")
	}
	res, _ := http.Get(h.http.URL + "/v1/health")
	if res.Header.Get("X-Content-Type-Options") != "nosniff" || !strings.Contains(res.Header.Get("Content-Security-Policy"), "default-src 'none'") {
		t.Fatalf("headers: %v", res.Header)
	}
}

func TestStateDocumentsKeepTheirLastRevisions(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	owner, _ := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "Demo"})
	for i := 0; i < 105; i++ {
		if status, out := h.call("PUT", "/v1/projects/demo/docs/board", owner.token, map[string]any{"base": i, "body": owner.sealed("demo", "doc:board", "Ym9hcmQ")}); status != 200 {
			t.Fatalf("put %d: %d %v", i, status, out)
		}
	}
	_, hist := h.call("GET", "/v1/projects/demo/docs/board/history?limit=1000", owner.token, nil)
	if n := len(hist["revisions"].([]any)); n > 20 {
		t.Fatalf("kept %d revisions", n)
	}
	if status, _ := h.call("GET", "/v1/projects/demo/docs/board?rev=3", owner.token, nil); status != 404 {
		t.Fatalf("an old revision is gone: %d", status)
	}
	// It goes on from where it was, and after a restart too.
	h.http.CloseClientConnections()
	h.http.Close()
	h.srv.Close()
	h2 := newHub(t, dir, nil)
	owner.h = h2
	owner.login()
	_, doc := h2.call("GET", "/v1/projects/demo/docs/board", owner.token, nil)
	if doc["rev"].(float64) != 105 {
		t.Fatalf("latest: %v", doc)
	}
	if status, _ := h2.call("PUT", "/v1/projects/demo/docs/board", owner.token, map[string]any{"base": 105, "body": owner.sealed("demo", "doc:board", "Ym9hcmQ")}); status != 200 {
		t.Fatalf("put after restart: %d", status)
	}
}

func TestKeysAreGivenToActiveDevicesAndGoneWithThem(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "demo"})
	third := h.newDevice()
	third.register("app", "")
	grant := func(from *device, project, key, to string) envelope.Envelope {
		return from.record(envelope.RecordGrant, map[string]any{"project": project, "key": key, "to": to, "box": from.box()["box"]})
	}
	post := func(d *device, grants ...envelope.Envelope) int {
		status, _ := h.call("POST", "/v1/projects/demo/keys", d.token, map[string]any{"grants": grants})
		return status
	}
	stream := owner.stream("")
	if status := post(node, grant(node, "demo", "key-one", owner.kid)); status != 200 {
		t.Fatalf("grant: %d", status)
	}
	if got := stream.next(t, "key"); got["from"] != node.kid || got["key"] != "key-one" {
		t.Fatalf("key event: %v", got)
	}
	// Signed by another device, for another project, for a device that waits, or for nobody.
	if post(owner, grant(node, "demo", "key-one", owner.kid)) != 400 || post(node, grant(node, "other", "key-one", owner.kid)) != 400 {
		t.Fatal("a grant is the sender's own, for this project")
	}
	if post(node, grant(node, "demo", "key-one", third.kid)) != 404 || post(node) != 400 {
		t.Fatal("only active devices get keys")
	}
	count := func(d *device) int {
		_, out := h.call("GET", "/v1/projects/demo/keys", d.token, nil)
		return len(out["grants"].([]any))
	}
	post(node, grant(node, "demo", "key-one", owner.kid)) // again: replaced
	post(node, grant(node, "demo", "key-two", owner.kid))
	if count(owner) != 2 || count(node) != 0 {
		t.Fatalf("grants: %d for the owner, %d for the node", count(owner), count(node))
	}
	_, given := h.call("GET", "/v1/projects/demo/keys?given=1", node.token, nil)
	if list := given["given"].([]any); len(list) != 2 || list[1].(map[string]any)["key"] != "key-two" || list[1].(map[string]any)["record"] != nil {
		t.Fatalf("given: %v", given)
	}
	// Kept over a restart; gone when the device is revoked.
	h.http.CloseClientConnections()
	h.http.Close()
	h.srv.Close()
	h2 := newHub(t, dir, nil)
	owner.h, node.h, h = h2, h2, h2
	owner.login()
	node.login()
	if count(owner) != 2 {
		t.Fatal("grants are kept")
	}
	h.call("POST", "/v1/devices/revoke", node.token, map[string]any{"envelope": node.sign(envelope.TypeRevoke, "*", map[string]any{"kid": owner.kid}, time.Minute)})
	h.until("a revoked device's keys are gone", func() bool {
		_, given = h.call("GET", "/v1/projects/demo/keys?given=1", node.token, nil)
		return len(given["given"].([]any)) == 0
	})
}

func TestRegisteringNeedsTheDevicesOwnEncryptionKey(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	a, b := h.newDevice(), h.newDevice()
	reg := func(enc any) int {
		status, _ := h.call("POST", "/v1/devices", "", map[string]any{"name": "a", "kind": "app", "jwk": a.jwk, "enc": enc})
		return status
	}
	if reg(nil) != 400 || reg(b.encRecord()) != 400 || reg(a.record(envelope.RecordEnc, map[string]any{"enc": map[string]any{"kty": "EC"}})) != 400 || reg(a.record(envelope.RecordResult, map[string]any{"enc": a.jwk})) != 400 {
		t.Fatal("registered without its own signed encryption key")
	}
	if status := reg(a.encRecord()); status != 202 {
		t.Fatalf("register: %d", status)
	}
}

func TestFilesAreClosedKeptForADayAndTakenOnce(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "demo"})
	id := strings.Repeat("ab", 16)
	at := "/v1/projects/demo/files/" + id
	closed := map[string]any{"n": "AAAAAAAAAAAAAAAA", "c": "Y2xvc2Vk"}
	for name, bad := range map[string]any{
		"in the clear": "aGVsbG8", "more than that": map[string]any{"n": "AAAAAAAAAAAAAAAA", "c": "Y2xvc2Vk", "name": "secret.png"}, "no nonce": map[string]any{"c": "Y2xvc2Vk"},
	} {
		if status, _ := h.call("PUT", at, owner.token, bad); status != 400 {
			t.Fatalf("%s: %d", name, status)
		}
	}
	if status, _ := h.call("PUT", at, "", closed); status != 401 {
		t.Fatalf("without a session: %d", status)
	}
	if status, _ := h.call("PUT", "/v1/projects/demo/files/..%2f..%2fdevices", owner.token, closed); status != 400 && status != 404 {
		t.Fatalf("a path as an id: %d", status)
	}
	if status, _ := h.call("PUT", "/v1/projects/nope/files/"+id, owner.token, closed); status != 404 {
		t.Fatalf("unknown project: %d", status)
	}
	if status, _ := h.call("PUT", at, owner.token, closed); status != 200 {
		t.Fatalf("put: %d", status)
	}
	if status, _ := h.call("PUT", at, node.token, closed); status != 409 {
		t.Fatalf("over another: %d", status)
	}
	if status, out := h.call("GET", at, node.token, nil); status != 200 || out["c"] != "Y2xvc2Vk" {
		t.Fatalf("get: %d %v", status, out)
	}
	h.call("DELETE", at, node.token, nil)
	if status, _ := h.call("GET", at, node.token, nil); status != 404 {
		t.Fatalf("taken: %d", status)
	}
	// Nobody took it: gone after a day, from the disk too.
	h.call("PUT", at, owner.token, closed)
	h.clock.add(25 * time.Hour)
	owner.login()
	if status, _ := h.call("GET", at, owner.token, nil); status != 404 {
		t.Fatalf("after a day: %d", status)
	}
	h.srv.Store().SweepFiles(h.clock.now())
	if left, _ := os.ReadDir(filepath.Join(dir, "files", "demo")); len(left) != 0 {
		t.Fatalf("left on disk: %v", left)
	}
}

func TestAFileMayTakeLongerThanOtherRequests(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "Demo"})
	// The hub as main.go serves it, with a shorter time for a request.
	const short = 300 * time.Millisecond
	slow := httptest.NewUnstartedServer(h.srv.Handler())
	slow.Config.ReadTimeout, slow.Config.WriteTimeout = short, short
	slow.Start()
	defer slow.Close()
	send := func(method, path string, body any) (int, error) {
		raw, _ := json.Marshal(body)
		r, w := io.Pipe()
		go func() {
			_, _ = w.Write(raw[:len(raw)/2])
			time.Sleep(3 * short)
			_, _ = w.Write(raw[len(raw)/2:])
			_ = w.Close()
		}()
		req, _ := http.NewRequest(method, slow.URL+path, r)
		req.ContentLength = int64(len(raw))
		req.Header.Set("Authorization", "Bearer "+owner.token)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			return 0, err
		}
		defer res.Body.Close()
		return res.StatusCode, nil
	}
	file := map[string]any{"n": "AAAAAAAAAAAAAAAA", "c": strings.Repeat("Y2xvc2Vk", 1000)}
	if status, err := send("PUT", "/v1/projects/demo/files/"+strings.Repeat("ab", 16), file); status != 200 {
		t.Fatalf("a file that takes its time: %d %v", status, err)
	}
	// Anything else that comes so slowly is given up, also with a session.
	if status, _ := send("PUT", "/v1/projects/demo/docs/board", map[string]any{"base": 0, "body": owner.sealed("demo", "doc:board", "Ym9hcmQ")}); status == 200 {
		t.Fatal("a document may not take that long")
	}
	// Without a session nobody gets more time.
	owner.token = "none"
	if status, _ := send("PUT", "/v1/projects/demo/files/"+strings.Repeat("cd", 16), file); status == 200 {
		t.Fatal("a file from nobody")
	}
}
