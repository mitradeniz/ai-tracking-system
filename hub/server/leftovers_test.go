package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

func (h *hub) revokedBy(kid string) string {
	d, _ := h.srv.store.Device(kid)
	if d.Revocation == nil {
		return ""
	}
	return d.Revocation.Kid
}

// The first computer is taken out twice, from both that are left. The one that stayed the first time stays.
func TestADeviceThatIsOutTakesNobodyAlongLater(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	first, second := pair(t, h)
	phone := h.joins(first, "app")
	third := h.joins(second, "node")
	fourth := h.joins(second, "app")
	if status, out := second.revoke(first.kid); status != 200 || len(out["revoked"].([]any)) != 2 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	was, _ := h.srv.store.Device(first.kid)
	told := second.stream("")
	h.clock.add(time.Second)
	status, out := third.revoke(first.kid)
	if list, ok := out["revoked"].([]any); status != 200 || out["state"] != Revoked || !ok || len(list) != 0 {
		t.Fatalf("a second time: %d %v", status, out)
	}
	for _, d := range []*device{second, third, fourth} {
		if h.state(d.kid) != Active {
			t.Fatal("a device that is in went too")
		}
		if status, _ := h.call("GET", "/v1/devices", d.token, nil); status != 200 {
			t.Fatalf("its session: %d", status)
		}
	}
	// Each computer has a list of its own and may trust the one that signed now: it is told.
	if e := told.next(t, "device"); e["kid"] != first.kid || e["envelope"].(map[string]any)["kid"] != third.kid {
		t.Fatalf("told: %v", e)
	}
	// The hub keeps the first one, so nobody can put a worthless one in its place.
	if now, _ := h.srv.store.Device(first.kid); h.revokedBy(first.kid) != second.kid || now.RevokedAt != was.RevokedAt {
		t.Fatalf("kept: %s at %d", h.revokedBy(first.kid), now.RevokedAt)
	}

	// The phone went along: nothing signed names it yet. A computer that trusts it by itself needs that.
	if h.revokedBy(phone.kid) != "" {
		t.Fatal("the phone was not named")
	}
	if status, _ := third.revoke(phone.kid); status != 200 || h.revokedBy(phone.kid) != third.kid {
		t.Fatalf("the phone, by name: %d, kept: %q", status, h.revokedBy(phone.kid))
	}
	// The word of a device that is out itself counts for nobody any more, but for what it said of itself.
	if status, _ := fourth.revoke(fourth.kid); status != 200 {
		t.Fatalf("itself: %d", status)
	}
	last := h.joins(third, "node")
	if status, _ := last.revoke(third.kid); status != 200 {
		t.Fatalf("the third: %d", status)
	}
	for _, d := range []*device{phone, fourth} {
		if status, _ := last.revoke(d.kid); status != 200 {
			t.Fatalf("again: %d", status)
		}
	}
	if h.revokedBy(phone.kid) != last.kid || h.revokedBy(fourth.kid) != fourth.kid {
		t.Fatalf("kept: %s and %s", h.revokedBy(phone.kid), h.revokedBy(fourth.kid))
	}
	h = h.restart(second, last)
	if h.revokedBy(phone.kid) != last.kid || h.revokedBy(first.kid) != second.kid || h.state(second.kid) != Active {
		t.Fatal("not saved")
	}
}

func TestProjectsOfDevicesThatAreOutMakeRoom(t *testing.T) {
	dir := t.TempDir()
	max := defaultQuota
	max.projects, max.projectsOf = 5, 4
	s := storeWith(t, dir, max)
	create := func(id, by string) error {
		_, _, err := s.PutProject(id, id, by, 1)
		return err
	}
	for _, id := range []string{"both", "full", "empty", "keys"} {
		project(t, s, id, "a")
	}
	project(t, s, "own", "b")
	add(t, s, "full", "a", "1", 500)
	add(t, s, "both", "a", "1", 500)
	for _, id := range []string{"full", "both"} {
		if _, err := write(t, s, id, "board", "a", 500); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.PutFile("full", fileID(1), "a", []byte("{}"), time.Now()); err != nil {
		t.Fatal(err)
	}
	add(t, s, "both", "b", "1", 5)
	for _, g := range []struct{ project, from, to string }{{"keys", "b", "b"}, {"full", "a", "b"}} {
		if err := s.PutGrants(g.project, []Grant{{From: g.from, To: g.to, Key: "k"}}); err != nil {
			t.Fatal(err)
		}
	}
	// As long as the one that made them is in, they are its own.
	if err := create("one", "b"); !errors.Is(err, ErrFull) {
		t.Fatalf("all places are taken: %v", err)
	}
	if _, err := s.Revoke("a", "b", envelope.Envelope{}, 1); err != nil {
		t.Fatal(err)
	}
	has := func(want ...string) {
		t.Helper()
		got := []string{}
		for _, p := range s.Projects() {
			got = append(got, p.ID)
		}
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Fatalf("projects %v, not %v", got, want)
		}
	}
	has("both", "empty", "full", "keys", "own")
	// The emptiest goes first, and only as many as are needed.
	if err := create("one", "b"); err != nil {
		t.Fatalf("one more: %v", err)
	}
	has("both", "full", "keys", "one", "own")
	if err := create("two", "b"); err != nil {
		t.Fatalf("two more: %v", err)
	}
	has("both", "keys", "one", "own", "two")
	for _, gone := range []string{"events/full.jsonl", "docs/full", "files/full", "keys/full.json", "events/empty.jsonl"} {
		if _, err := os.Stat(filepath.Join(dir, gone)); !os.IsNotExist(err) {
			t.Errorf("%s is still there: %v", gone, err)
		}
	}
	keysAgree(t, s)
	// Where a device that is in wrote something, or gave a key, nothing goes.
	if err := create("three", "b"); !errors.Is(err, ErrFull) {
		t.Fatalf("those in use stay: %v", err)
	}
	has("both", "keys", "one", "own", "two")
	if got, _, _ := s.EventsAfter("both", 0, 10); len(got) != 2 {
		t.Fatalf("%d events", len(got))
	}
	s.Close()
	s, err := OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	has("both", "keys", "one", "own", "two")
	if len(s.grants["full"]) != 0 || len(s.grants["keys"]) != 1 {
		t.Fatalf("keys: %v", s.grants)
	}
	// A project with that id later is a new one.
	s.max = max
	s.max.projects, s.max.projectsOf = 10, 10
	project(t, s, "full", "b")
	if got, last, err := s.EventsAfter("full", 0, 10); err != nil || len(got) != 0 || last != 0 {
		t.Fatalf("%d events, last %d: %v", len(got), last, err)
	}
}

// proxied is a hub behind a proxy that says where each request is from.
func proxied(t *testing.T, openLimit int) (*hub, func(ip string)) {
	t.Helper()
	c := &clock{t: time.Now()}
	srv, err := New(Config{DataDir: t.TempDir(), HubID: hubID, SetupCode: "SETUPCODE123", OpenLimit: openLimit, TrustProxy: true, Logger: log.New(io.Discard, "", 0), Now: c.now})
	if err != nil {
		t.Fatal(err)
	}
	from := ""
	handler := srv.Handler()
	h := &hub{t: t, srv: srv, clock: c, http: httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Header.Set("X-Forwarded-For", from)
		handler.ServeHTTP(w, r)
	}))}
	t.Cleanup(func() { h.http.Close(); srv.Close() })
	return h, func(ip string) { from = ip }
}

func TestStrangersDoNotKeepThePersonFromPairing(t *testing.T) {
	h, at := proxied(t, 1000)
	register := func(ip string, want int) {
		t.Helper()
		at(ip)
		if status, _ := h.newDevice().register("app", ""); status != want {
			t.Fatalf("from %s: %d, not %d", ip, status, want)
		}
	}
	at("198.51.100.7")
	owner, _ := pair(t, h)
	strangers := func() {
		t.Helper()
		for a := 1; a <= 4; a++ {
			for i := 0; i < maxPendingFrom; i++ {
				register(fmt.Sprintf("192.0.2.%d", a), http.StatusAccepted)
			}
		}
		register("192.0.2.5", http.StatusTooManyRequests)
	}
	strangers()
	// Where a device of the person is signed in there is room, if not for any number.
	for i := 0; i < maxPendingFrom; i++ {
		register("198.51.100.7", http.StatusAccepted)
	}
	register("198.51.100.7", http.StatusTooManyRequests)
	register("192.0.2.5", http.StatusTooManyRequests)
	// Only as long as it is signed in.
	at("203.0.113.9")
	owner.login()
	h.clock.add(time.Minute)
	register("203.0.113.9", http.StatusAccepted)
	if status, _ := h.call("DELETE", "/v1/auth/session", owner.token, nil); status != 200 {
		t.Fatalf("sign out: %d", status)
	}
	register("203.0.113.9", http.StatusTooManyRequests)
	// The others' sessions, from the first address, end by themselves.
	h.clock.add(sessionTTL)
	strangers()
	register("198.51.100.7", http.StatusTooManyRequests)
}

func TestANetworkOfIPv6IsOneAddress(t *testing.T) {
	h, at := proxied(t, 1000)
	register := func(ip string) int {
		at(ip)
		status, _ := h.newDevice().register("app", "")
		return status
	}
	for i := 0; i < maxPendingFrom; i++ {
		if status := register(fmt.Sprintf("2001:db8:1:%x::%x", i*7, i+1)); status != http.StatusAccepted {
			t.Fatalf("device %d: %d", i+1, status)
		}
	}
	for ip, want := range map[string]int{"2001:db8:1:ffff::9": 429, "2001:db8:2::1": 202, "192.0.2.1": 202} {
		if status := register(ip); status != want {
			t.Fatalf("%s: %d, not %d", ip, status, want)
		}
	}
	// An address of IPv4 is the same one however it is written.
	for i := 0; i < maxPendingFrom-1; i++ {
		register("::ffff:192.0.2.1")
	}
	if status := register("192.0.2.1"); status != http.StatusTooManyRequests {
		t.Fatalf("written in two ways: %d", status)
	}
	// How often one may ask goes by it too.
	h, at = proxied(t, 3)
	asks := func(ip string) int {
		at(ip)
		status, _ := h.call("POST", "/v1/auth/challenge", "", map[string]any{"kid": "d_x"})
		return status
	}
	for i := 0; i < 3; i++ {
		if status := asks(fmt.Sprintf("2001:db8:1:%d::1", i)); status != http.StatusForbidden {
			t.Fatalf("request %d: %d", i+1, status)
		}
	}
	if status := asks("2001:db8:1:9::1"); status != http.StatusTooManyRequests {
		t.Fatalf("from one more address there: %d", status)
	}
	if status := asks("2001:db8:2::1"); status != http.StatusForbidden {
		t.Fatalf("from another network: %d", status)
	}
}

// A device that does the same thing without end pushes nothing out of the log: neither what it did before nor what
// others did.
func TestABusyDeviceDoesNotAgeTheLog(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	refused := map[string]any{"envelope": map[string]any{"kid": phone.kid}}
	count := func(action string) (n int, more float64) {
		for _, e := range h.srv.store.ReadAudit() {
			if e["action"] == action && e["kid"] == phone.kid {
				n++
				m, _ := e["more"].(float64)
				more += m
			}
		}
		return n, more
	}
	const no = "approval refused: not a computer, and its key does not ask for the person"
	flood := func() {
		t.Helper()
		for i := 0; i < 100; i++ {
			if status, _ := h.call("POST", "/v1/devices/approve", phone.token, refused); status != 403 {
				t.Fatalf("an approval by a phone: %d", status)
			}
			command := phone.sign(envelope.TypeCmd, node.kid, phone.box(), time.Minute)
			if status, out := h.call("POST", "/v1/commands", phone.token, map[string]any{"envelope": command}); status != 202 {
				t.Fatalf("command: %d %v", status, out)
			}
		}
	}
	flood()
	for _, action := range []string{no, "sent a command"} {
		if n, more := count(action); n != auditBurst || more != 0 {
			t.Fatalf("%s: %d entries, %v more", action, n, more)
		}
	}
	// It goes on being told, with how many were left out.
	h.clock.add(61 * time.Second)
	flood()
	for _, action := range []string{no, "sent a command"} {
		if n, more := count(action); n != auditBurst+1 || more != 100-auditBurst {
			t.Fatalf("%s: %d entries, %v more", action, n, more)
		}
	}
	// Another device's is not among them, and who comes and goes is always written down.
	if status, _ := h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": owner.sign(envelope.TypeCmd, node.kid, owner.box(), time.Minute)}); status != 202 {
		t.Fatalf("the owner's command: %d", status)
	}
	for i := 0; i < auditBurst+5; i++ {
		d := h.phone(owner)
		if status, _ := owner.revoke(d.kid); status != 200 {
			t.Fatalf("revoke: %d", status)
		}
	}
	seen := map[any]int{}
	for _, e := range h.srv.store.ReadAudit() {
		if e["kid"] == owner.kid {
			seen[e["action"]]++
		}
	}
	if seen["sent a command"] != 1 || seen["approved a device"] != auditBurst+7 || seen["revoked a device"] != auditBurst+5 {
		t.Fatalf("the owner's: %v", seen)
	}
}

// The hub starts again, and the computer that manages a project knows nothing of it: no other one gets it first.
func TestALeaseOutlivesARestart(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.project(owner, "p")
	take := func(d *device) (int, map[string]any) {
		return h.call("POST", "/v1/projects/p/leases/lead", d.token, map[string]any{"ttlMs": 30000})
	}
	is := func(what string, d *device, status int, holder string, epoch int) {
		t.Helper()
		if got, l := take(d); got != status || l["holder"] != holder || l["epoch"] != float64(epoch) {
			t.Fatalf("%s: %d %v", what, got, l)
		}
	}
	is("taken", node, 200, node.kid, 1)
	h.clock.add(9 * time.Second)
	h = h.restart(owner, node)
	is("another one, first after the restart", owner, 409, node.kid, 1)
	is("its holder goes on", node, 200, node.kid, 1)
	// One that does not come back has it no longer than before.
	h = h.restart(owner, node)
	h.clock.add(29 * time.Second)
	is("not yet", owner, 409, node.kid, 1)
	h.clock.add(2 * time.Second)
	is("then", owner, 200, owner.kid, 2)
	h = h.restart(owner, node)
	is("the new holder is known", node, 409, owner.kid, 2)
	// Given back, it is free at once, and the count goes on.
	if status, _ := h.call("DELETE", "/v1/projects/p/leases/lead", owner.token, nil); status != 200 {
		t.Fatalf("given back: %d", status)
	}
	h = h.restart(owner, node)
	is("free", node, 200, node.kid, 3)
	// One that ran out does not begin again with the hub, whatever was written down since.
	h.project(owner, "q")
	h.clock.add(31 * time.Second)
	if status, _ := h.call("POST", "/v1/projects/q/leases/lead", owner.token, map[string]any{"ttlMs": 30000}); status != 200 {
		t.Fatalf("another project: %d", status)
	}
	h = h.restart(owner, node)
	is("ran out before the restart", owner, 200, owner.kid, 4)
	// Whatever is in the file, the hub starts, and no lease is longer than one may be.
	file := filepath.Join(h.dir, "leases.json")
	long, _ := json.Marshal(map[string]savedLease{"p/lead": {Holder: node.kid, TTLMs: 1 << 40, Epoch: 3}, "gone/lead": {Holder: node.kid, TTLMs: 1000, Epoch: 1}})
	for _, content := range []string{string(long), "{"} {
		if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		h = h.restart(owner, node)
		h.clock.add(maxLeaseTTL + time.Second)
		if status, _ := take(owner); status != 200 {
			t.Fatalf("after %q: %d", content, status)
		}
	}
}
