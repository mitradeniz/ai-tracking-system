package server

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

func (d *device) revoke(kid string) (int, map[string]any) {
	return d.h.call("POST", "/v1/devices/revoke", d.token, map[string]any{"envelope": d.sign(envelope.TypeRevoke, "*", map[string]any{"kid": kid}, time.Minute)})
}

// joins: a new device that "by" lets in, signed in.
func (h *hub) joins(by *device, kind string) *device {
	h.t.Helper()
	d := h.newDevice()
	d.register(kind, "")
	if status, out := by.approve(d, kind); status != 200 {
		h.t.Fatalf("approve: %d %v", status, out)
	}
	d.login()
	return d
}

func (h *hub) state(kid string) string {
	d, _ := h.srv.store.Device(kid)
	return d.State
}

// ended: the stream is closed by the hub, soon.
func (s *sse) ended(t *testing.T) {
	t.Helper()
	timeout := time.After(5 * time.Second)
	for {
		select {
		case _, open := <-s.events:
			if !open {
				return
			}
		case <-timeout:
			t.Fatal("the stream goes on")
		}
	}
}

func TestWithADeviceGoThoseItLetIn(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	owner, node := pair(t, h)
	child := h.joins(node, "node")
	grandchild := h.joins(child, "app")
	other := h.joins(owner, "app")
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	grant := owner.record(envelope.RecordGrant, map[string]any{"project": "p", "key": "k", "to": grandchild.kid, "box": map[string]any{}})
	if status, out := h.call("POST", "/v1/projects/p/keys", owner.token, map[string]any{"grants": []any{grant}}); status != 200 {
		t.Fatalf("grant: %d %v", status, out)
	}
	open, told := grandchild.stream(""), other.stream("")
	if status, out := owner.revoke(node.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	} else if list, _ := out["revoked"].([]any); len(list) != 3 {
		t.Errorf("revoked: %v", out)
	}
	open.ended(t)
	seen := map[any]bool{}
	for i := 0; i < 3; i++ {
		seen[told.next(t, "device")["kid"]] = true
	}
	for _, d := range []*device{node, child, grandchild} {
		if h.state(d.kid) != Revoked || !seen[d.kid] {
			t.Fatalf("%s: %s, told %v", d.kid, h.state(d.kid), seen[d.kid])
		}
		if status, _ := h.call("GET", "/v1/devices", d.token, nil); status != 401 {
			t.Fatalf("session: %d", status)
		}
	}
	for _, d := range []*device{owner, other} {
		if status, _ := h.call("GET", "/v1/devices", d.token, nil); status != 200 {
			t.Fatalf("one it did not let in: %d", status)
		}
	}
	if _, given := h.call("GET", "/v1/projects/p/keys?given=1", owner.token, nil); len(given["given"].([]any)) != 0 {
		t.Fatalf("keys: %v", given)
	}
	again, err := OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	if d, _ := again.Device(grandchild.kid); d.State != Revoked {
		t.Fatalf("after a restart: %s", d.State)
	}
}

// The first computer is lost, and the one it let in takes it out: the person is not locked out with it.
func TestTheDeviceThatRevokesStays(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	first, second := pair(t, h)
	phone, mine := h.joins(first, "app"), h.joins(second, "app")
	if status, out := second.revoke(first.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	for d, want := range map[*device]string{first: Revoked, phone: Revoked, second: Active, mine: Active} {
		if got := h.state(d.kid); got != want {
			t.Fatalf("%s: %s, not %s", d.kid, got, want)
		}
	}
}

// Another computer takes the lost one out once more, or had an old list: the one that did it first is not
// "let in by a device that goes" then, and the first revocation is the one that is kept.
func TestASecondRevocationChangesNothing(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	first, second := pair(t, h)
	third, phone := h.joins(second, "node"), h.joins(first, "app")
	if status, out := second.revoke(first.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	before, _ := h.srv.store.Device(first.kid)
	told := second.stream("")
	status, out := third.revoke(first.kid)
	if list, ok := out["revoked"].([]any); status != 200 || !ok || len(list) != 0 || out["state"] != Revoked {
		t.Fatalf("again: %d %v", status, out)
	}
	if after, _ := h.srv.store.Device(first.kid); *after.Revocation != *before.Revocation || after.RevokedAt != before.RevokedAt {
		t.Fatal("the first revocation is gone")
	}
	for d, want := range map[*device]string{first: Revoked, phone: Revoked, second: Active, third: Active} {
		if got := h.state(d.kid); got != want {
			t.Fatalf("%s: %s, not %s", d.kid, got, want)
		}
	}
	// The phone went with the first computer. One that trusts it by its code learns from this that it is out.
	if status, out := third.revoke(phone.kid); status != 200 {
		t.Fatalf("one that went with another: %d %v", status, out)
	}
	if kid := told.next(t, "device")["kid"]; kid != phone.kid {
		t.Fatalf("told of %v", kid)
	}
	if d, _ := h.srv.store.Device(phone.kid); d.Revocation == nil || d.Revocation.Kid != third.kid {
		t.Fatalf("its own revocation: %v", d.Revocation)
	}
}

// The one that signs stays, though the device that let it in went with another. Naming that one later takes nobody else.
func TestADeviceThatWentWithAnotherTakesNobodyWithItLater(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	first, second := pair(t, h)
	third := h.joins(second, "node")
	fourth := h.joins(third, "node")
	if status, out := third.revoke(first.kid); status != 200 || h.state(second.kid) != Revoked {
		t.Fatalf("revoke: %d %v", status, out)
	}
	if status, out := fourth.revoke(second.kid); status != 200 {
		t.Fatalf("one that went with another: %d %v", status, out)
	}
	for _, d := range []*device{third, fourth} {
		if got := h.state(d.kid); got != Active {
			t.Fatalf("%s: %s", d.kid, got)
		}
	}
}

func TestOneDeviceThatCanLetOthersInAlwaysStays(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.joins(node, "app")
	// With itself it would take out everybody.
	if status, _ := owner.revoke(owner.kid); status != 409 {
		t.Fatalf("with all others: %d", status)
	}
	if h.state(owner.kid) != Active || h.state(node.kid) != Active {
		t.Fatal("refused, and changed all the same")
	}
	if status, _ := node.revoke(node.kid); status != 200 {
		t.Fatalf("itself, with another computer there: %d", status)
	}
	phone := h.joins(owner, "app")
	if status, _ := owner.revoke(owner.kid); status != 409 {
		t.Fatalf("the last computer: %d", status)
	}
	if status, _ := phone.revoke(phone.kid); status != 200 {
		t.Fatalf("a phone itself: %d", status)
	}
}

func TestOfTwoThatRevokeEachOtherOneStays(t *testing.T) {
	for round := 0; round < 8; round++ {
		h := newHub(t, t.TempDir(), nil)
		owner, b := pair(t, h)
		c := h.joins(owner, "node")
		var wg sync.WaitGroup
		for _, pair := range [][2]*device{{b, c}, {c, b}} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				pair[0].revoke(pair[1].kid)
			}()
		}
		wg.Wait()
		if (h.state(b.kid) == Active) == (h.state(c.kid) == Active) {
			t.Fatalf("round %d: %s and %s", round, h.state(b.kid), h.state(c.kid))
		}
	}
}

// begun sends a request without its last byte; the function sends that and returns the status (0: cut off).
func (d *device) begun(t *testing.T, method, path string, body any) func() int {
	t.Helper()
	raw, _ := json.Marshal(body)
	conn, err := net.Dial("tcp", d.h.http.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	fmt.Fprintf(conn, "%s %s HTTP/1.1\r\nHost: hub\r\nAuthorization: Bearer %s\r\nContent-Length: %d\r\n\r\n%s", method, path, d.token, len(raw), raw[:len(raw)-1])
	time.Sleep(150 * time.Millisecond)
	return func() int {
		_, _ = conn.Write(raw[len(raw)-1:])
		_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
		res, err := http.ReadResponse(bufio.NewReader(conn), nil)
		if err != nil {
			return 0
		}
		res.Body.Close()
		return res.StatusCode
	}
}

func TestWhatARevokedDeviceHasBegunIsNotDone(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	command := node.sign(envelope.TypeCmd, owner.kid, node.box(), time.Minute)
	finish := map[string]func() int{
		"document": node.begun(t, "PUT", "/v1/projects/p/docs/board", map[string]any{"base": 0, "body": node.sealed("p", "doc:board", "eA")}),
		"event":    node.begun(t, "POST", "/v1/projects/p/events", map[string]any{"events": []any{map[string]any{"oid": "1", "event": node.sealed("p", "event:1", "eA")}}}),
		"lease":    node.begun(t, "POST", "/v1/projects/p/leases/lead", map[string]any{"ttlMs": 60000}),
		"command":  node.begun(t, "POST", "/v1/commands", map[string]any{"envelope": command}),
		"project":  node.begun(t, "PUT", "/v1/projects/q", map[string]any{"name": "q"}),
		"file":     node.begun(t, "PUT", "/v1/projects/p/files/"+strings.Repeat("a", 32), map[string]any{"n": strings.Repeat("A", 16), "c": "eA"}),
	}
	if status, out := owner.revoke(node.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	for what, f := range finish {
		if status := f(); status >= 200 && status < 300 {
			t.Errorf("%s: %d", what, status)
		}
	}
	if _, doc := h.call("GET", "/v1/projects/p/docs/board", owner.token, nil); doc["rev"] != float64(0) {
		t.Errorf("document: %v", doc)
	}
	if _, events := h.call("GET", "/v1/projects/p/events", owner.token, nil); events["last"] != float64(0) {
		t.Errorf("events: %v", events)
	}
	if _, lease := h.call("GET", "/v1/projects/p/leases/lead", owner.token, nil); lease["holder"] != nil {
		t.Errorf("lease: %v", lease)
	}
}

// What the store saves is checked again there: a request may be past every other check when its device goes.
func TestTheStoreSavesNothingOfARevokedDevice(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	owner.revoke(node.kid)
	s, now := h.srv.store, h.clock.now()
	_, _, project := s.PutProject("q", "q", node.kid, 1)
	_, _, events := s.AppendEvents("p", node.kid, []NewEvent{{Oid: "1", Event: json.RawMessage("{}")}}, 1)
	_, doc := s.PutDoc("p", "board", 0, json.RawMessage("{}"), node.kid, 1)
	_, device := s.UpdateDevice(owner.kid, node.kid, func(*Device) error { return nil })
	_, _, revoke := s.Revoke(owner.kid, node.kid, envelope.Envelope{}, 1)
	for what, err := range map[string]error{
		"project": project, "events": events, "document": doc, "device": device, "revocation": revoke,
		"file": s.PutFile("p", strings.Repeat("a", 32), node.kid, []byte("{}"), now),
		"key":  s.PutGrants("p", []Grant{{From: node.kid, To: owner.kid, Key: "k"}}),
	} {
		if err != errInactive {
			t.Errorf("%s: %v", what, err)
		}
	}
}

// A stream that is far behind has much to send when its device goes: it gets no more of them.
func TestAStreamThatIsBehindEndsWithItsDevice(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	big := strings.Repeat("A", 120_000)
	for i := 0; i < 2; i++ {
		events := []any{}
		for j := 0; j < 30; j++ {
			events = append(events, map[string]any{"oid": fmt.Sprint(i, "-", j), "event": owner.sealed("p", "event:"+fmt.Sprint(i, "-", j), big)})
		}
		if status, out := h.call("POST", "/v1/projects/p/events", owner.token, map[string]any{"events": events}); status != 200 {
			t.Fatalf("events: %d %v", status, out)
		}
	}
	conn, err := net.Dial("tcp", h.http.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	fmt.Fprintf(conn, "GET /v1/stream?after=p:0 HTTP/1.1\r\nHost: hub\r\nAuthorization: Bearer %s\r\n\r\n", node.token)
	// It reads nothing until the hub cannot send any more.
	time.Sleep(300 * time.Millisecond)
	if status, _ := owner.revoke(node.kid); status != 200 {
		t.Fatalf("revoke: %d", status)
	}
	time.Sleep(endGrace + 300*time.Millisecond)
	total, buf := 0, make([]byte, 1<<20)
	_ = conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	for {
		n, err := conn.Read(buf)
		total += n
		if err != nil {
			if ne, ok := err.(net.Error); ok && ne.Timeout() {
				t.Fatal("the stream goes on")
			}
			break
		}
	}
	// What was on its way already (the system's buffers), not all 7 MB.
	if total > 4<<20 {
		t.Fatalf("read after it was revoked: %d KB", total>>10)
	}
}

func TestAStreamEndsWithItsSession(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	// Signed out: that session's, not the one of another.
	first := node.stream("")
	token := node.token
	node.login()
	second := node.stream("")
	if status, _ := h.call("DELETE", "/v1/auth/session", token, nil); status != 200 {
		t.Fatalf("sign out: %d", status)
	}
	first.ended(t)
	h.call("PUT", "/v1/projects/p/docs/board", owner.token, map[string]any{"base": 0, "body": owner.sealed("p", "doc:board", "eA")})
	second.next(t, "doc")
	// Expired: it gets nothing that comes after that.
	h.clock.add(sessionTTL + time.Second)
	owner.login()
	if status, _ := h.call("PUT", "/v1/projects/p/docs/board", owner.token, map[string]any{"base": 1, "body": owner.sealed("p", "doc:board", "eQ")}); status != 200 {
		t.Fatalf("document: %d", status)
	}
	timeout := time.After(5 * time.Second)
	for {
		select {
		case e, open := <-second.events:
			if !open {
				return
			}
			if e[0] == "doc" {
				t.Fatalf("after the session: %v", e)
			}
		case <-timeout:
			t.Fatal("the stream goes on")
		}
	}
}
