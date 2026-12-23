package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// phone lets a phone in and signs it in.
func (h *hub) phone(by *device) *device {
	h.t.Helper()
	d := h.newDevice()
	d.register("app", "")
	if status, out := by.approve(d, "app"); status != 200 {
		h.t.Fatalf("approve: %d %v", status, out)
	}
	d.login()
	return d
}

func (h *hub) restart(devices ...*device) *hub {
	h.t.Helper()
	h.http.CloseClientConnections()
	h.http.Close()
	h.srv.Close()
	next := newHub(h.t, h.dir, h.clock)
	for _, d := range devices {
		d.h = next
		d.login()
	}
	return next
}

// storeWith is a store of its own with two computers and these limits.
func storeWith(t *testing.T, dir string, max quota) *Store {
	t.Helper()
	s, err := OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	s.max = max
	for _, kid := range []string{"a", "b"} {
		if err := s.PutDevice(Device{Kid: kid, Kind: "node", State: Active}); err != nil {
			t.Fatal(err)
		}
	}
	return s
}

var texts atomic.Int64

// text is n characters that were not there before.
func text(n int) json.RawMessage {
	raw := fmt.Sprintf("%0*d", n, texts.Add(1))
	return json.RawMessage(`"` + raw[len(raw)-n:] + `"`)
}

func add(t *testing.T, s *Store, project, by, oid string, n int) EventRecord {
	t.Helper()
	got, _, err := s.AppendEvents(project, by, []NewEvent{{Oid: oid, Event: text(n)}}, 1)
	if err != nil || len(got) != 1 {
		t.Fatalf("event %s: %v %v", oid, got, err)
	}
	return got[0]
}

func write(t *testing.T, s *Store, project, name, by string, n int) (int64, error) {
	t.Helper()
	now, err := s.Doc(project, name, 0)
	if err != nil {
		t.Fatal(err)
	}
	r, err := s.PutDoc(project, name, now.Rev, text(n), by, 1)
	return r.Rev, err
}

func project(t *testing.T, s *Store, id, by string) {
	t.Helper()
	if _, _, err := s.PutProject(id, id, by, 1); err != nil {
		t.Fatal(err)
	}
}

func TestReadingADocumentThatIsNotThereMakesNoFile(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "Demo"})
	for i := 0; i < 50; i++ {
		at := fmt.Sprintf("/v1/projects/demo/docs/n%d", i)
		if status, doc := h.call("GET", at, owner.token, nil); status != 200 || doc["rev"] != float64(0) {
			t.Fatalf("read: %d %v", status, doc)
		}
		if status, hist := h.call("GET", at+"/history", owner.token, nil); status != 200 || len(hist["revisions"].([]any)) != 0 {
			t.Fatalf("history: %d %v", status, hist)
		}
	}
	if files, _ := os.ReadDir(filepath.Join(h.dir, "docs", "demo")); len(files) != 0 || len(h.srv.store.docs["demo"]) != 0 {
		t.Fatalf("%d files", len(files))
	}
}

func TestADocumentIsSignedByItsWriterForItsPlace(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	for _, id := range []string{"p", "q"} {
		h.call("PUT", "/v1/projects/"+id, owner.token, map[string]any{"name": id})
	}
	put := func(d *device, base int, body any) int {
		status, _ := h.call("PUT", "/v1/projects/p/docs/board", d.token, map[string]any{"base": base, "body": body})
		return status
	}
	good := owner.sealed("p", "doc:board", "Z29vZA")
	if status := put(owner, 0, good); status != 200 {
		t.Fatalf("signed: %d", status)
	}
	unsigned, changed := owner.sealed("p", "doc:board", "eA"), owner.sealed("p", "doc:board", "eA")
	unsigned["sig"] = strings.Repeat("A", 86)
	changed["c"] = "eQ"
	for name, body := range map[string]any{
		"with no true signature": unsigned, "changed after it was signed": changed,
		"for another project": owner.sealed("q", "doc:board", "eA"), "for another document": owner.sealed("p", "doc:manager", "eA"),
		"of another computer": node.sealed("p", "doc:board", "eA"),
	} {
		if status := put(owner, 1, body); status != 400 {
			t.Errorf("%s: %d", name, status)
		}
	}
	if status := put(phone, 1, phone.sealed("p", "doc:board", "eA")); status != 403 {
		t.Errorf("a phone writes a document: %d", status)
	}
	if _, doc := h.call("GET", "/v1/projects/p/docs/board", phone.token, nil); doc["rev"] != float64(1) || doc["body"].(map[string]any)["c"] != "Z29vZA" {
		t.Fatalf("what was there: %v", doc)
	}
	// What was there before does not come back by itself, also not after a restart.
	if status := put(owner, 1, owner.sealed("p", "doc:board", "bmV3")); status != 200 {
		t.Fatalf("the next: %d", status)
	}
	if status := put(owner, 2, good); status != 400 {
		t.Errorf("an older one put back: %d", status)
	}
	h = h.restart(owner, node, phone)
	if status := put(owner, 2, good); status != 400 {
		t.Errorf("an older one put back after a restart: %d", status)
	}
	event := owner.sealed("p", "event:e1", "eA")
	event["sig"] = strings.Repeat("A", 86)
	if status, _ := h.call("POST", "/v1/projects/p/events", owner.token, map[string]any{"events": []any{map[string]any{"oid": "e1", "event": event}}}); status != 400 {
		t.Errorf("an event with no true signature: %d", status)
	}
	if status, _ := h.call("POST", "/v1/projects/p/events", owner.token, map[string]any{"events": []any{map[string]any{"oid": "e2", "event": owner.sealed("p", "event:e1", "eA")}}}); status != 400 {
		t.Errorf("an event of another place: %d", status)
	}
}

func TestOnlyAComputerManagesAProject(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	const lead = "/v1/projects/p/leases/lead"
	if status, _ := h.call("POST", lead, phone.token, map[string]any{"ttlMs": 30000}); status != 403 {
		t.Fatalf("a phone takes the lead: %d", status)
	}
	if status, l := h.call("POST", lead, node.token, map[string]any{"ttlMs": 30000}); status != 200 || l["epoch"] != float64(1) {
		t.Fatalf("a computer: %d %v", status, l)
	}
	// A phone sees who has it, but is nobody who waits for it.
	if status, l := h.call("GET", lead+"?seek=1", phone.token, nil); status != 200 || l["holder"] != node.kid || l["seekers"] != nil {
		t.Fatalf("a phone looks: %d %v", status, l)
	}
	if _, l := h.call("GET", lead+"?seek=1", owner.token, nil); len(l["seekers"].([]any)) != 1 {
		t.Fatalf("a computer waits: %v", l)
	}
	if status, _ := h.call("DELETE", lead, phone.token, nil); status != 409 {
		t.Fatalf("a phone lets go of it: %d", status)
	}
	// There is one lease; asking for others leaves nothing behind.
	for i := 0; i < 20; i++ {
		if status, _ := h.call("GET", fmt.Sprintf("/v1/projects/p/leases/l%d", i), node.token, nil); status != 404 {
			t.Fatalf("another lease: %d", status)
		}
	}
	if len(h.srv.leases) != 1 {
		t.Fatalf("%d leases", len(h.srv.leases))
	}
}

func TestOldEventsMakeRoomForNewOnes(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	max := defaultQuota
	max.eventBytes = 40_000
	s := storeWith(t, dir, max)
	project(t, s, "p", "a")
	add(t, s, "p", "b", "quiet", 100)
	for i := 0; i < 500; i++ {
		if r := add(t, s, "p", "a", fmt.Sprint(i), 1000); r.Seq != int64(i)+2 {
			t.Fatalf("event %d has number %d", i, r.Seq)
		}
		if n := size(t, s.eventsPath("p")); n > max.eventBytes {
			t.Fatalf("the file has %d bytes after event %d", n, i)
		}
	}
	// The newest are there, in order; the device that wrote little keeps what it wrote.
	check := func(s *Store) {
		t.Helper()
		all, last, err := s.EventsAfter("p", 0, 5000)
		if err != nil || last != 501 || all[0].Oid != "quiet" || all[len(all)-1].Oid != "499" || len(all) < 20 {
			t.Fatalf("%d events, last %d: %v", len(all), last, err)
		}
		for i := 2; i < len(all); i++ {
			if all[i].Seq != all[i-1].Seq+1 || len(all[i].Event) != 1002 {
				t.Fatalf("event %d after %d, %d bytes", all[i].Seq, all[i-1].Seq, len(all[i].Event))
			}
		}
		if next, _, _ := s.EventsAfter("p", 5, 1); len(next) != 1 || next[0].Seq != all[1].Seq {
			t.Fatalf("after one that is gone: %v", next)
		}
	}
	check(s)
	s.Close()
	again := storeWith(t, dir, max)
	check(again)
	if got, _, _ := again.AppendEvents("p", "a", []NewEvent{{Oid: "499", Event: text(1)}}, 1); len(got) != 0 {
		t.Fatal("one that is there was saved again")
	}
	// Many small ones: their number is limited too.
	again.max.events = 20
	for i := 0; i < 100; i++ {
		add(t, again, "p", "b", fmt.Sprint("s", i), 1)
		if n := len(again.events["p"].recs); n > 20 {
			t.Fatalf("%d events", n)
		}
	}
}

func TestDocumentsKeepTheirLastRevisionWithinTheProjectsRoom(t *testing.T) {
	t.Parallel()
	max := defaultQuota
	max.docBytes, max.docs = 50_000, 3
	s := storeWith(t, t.TempDir(), max)
	project(t, s, "p", "a")
	for i := 1; i <= 60; i++ {
		for _, name := range []string{"plan", "board"} {
			if rev, err := write(t, s, "p", name, "a", 5000); err != nil || rev != int64(i) {
				t.Fatalf("%s %d: %d %v", name, i, rev, err)
			}
		}
		if n := s.docsSize("p"); n > max.docBytes+6000 {
			t.Fatalf("%d bytes", n)
		}
	}
	// Older ones as far as there is room, and always the last.
	hist, _ := s.History("p", "plan", 100)
	if len(hist) < 2 || hist[0].Rev != 60 {
		t.Fatalf("the plan's history: %v", hist)
	}
	if old, err := s.Doc("p", "plan", hist[1].Rev); err != nil || old.Rev != 59 || len(old.Body) != 5002 {
		t.Fatalf("an older revision: %v", err)
	}
	if _, err := s.Doc("p", "plan", 1); !errors.Is(err, errNotFound) {
		t.Fatalf("one that is gone: %v", err)
	}
	// One that does not fit is refused, and what is there stays.
	if _, err := write(t, s, "p", "manager", "b", 60_000); !errors.Is(err, ErrFull) {
		t.Fatalf("too large: %v", err)
	}
	for _, name := range []string{"plan", "board"} {
		if doc, _ := s.Doc("p", name, 0); doc.Rev != 60 {
			t.Fatalf("%s: %d", name, doc.Rev)
		}
	}
	if _, err := write(t, s, "p", "manager", "b", 100); err != nil {
		t.Fatal(err)
	}
	if _, err := write(t, s, "p", "fourth", "a", 100); !errors.Is(err, ErrFull) {
		t.Fatalf("one document too many: %v", err)
	}
	// What a device left that was taken out makes room.
	if _, err := s.UpdateDevice("b", "a", func(d *Device) error { d.State = Revoked; return nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := write(t, s, "p", "fourth", "a", 100); err != nil {
		t.Fatalf("after the other was taken out: %v", err)
	}
	if doc, _ := s.Doc("p", "manager", 0); doc.Rev != 0 {
		t.Fatal("the document of a device that is not in any more")
	}
}

func TestAllProjectsTogetherHaveALimit(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	max := defaultQuota
	max.bytes, max.projects, max.projectsOf = 100_000, 3, 2
	s := storeWith(t, dir, max)
	for _, id := range []string{"small", "large"} {
		project(t, s, id, "a")
	}
	if _, _, err := s.PutProject("third", "third", "a", 1); !errors.Is(err, ErrFull) {
		t.Fatalf("more projects than one device may make: %v", err)
	}
	project(t, s, "third", "b")
	if _, _, err := s.PutProject("fourth", "fourth", "b", 1); !errors.Is(err, ErrFull) {
		t.Fatalf("more projects than there may be: %v", err)
	}
	if _, _, err := s.PutProject("small", "renamed", "b", 1); err != nil {
		t.Fatalf("one that is there: %v", err)
	}
	add(t, s, "small", "a", "first", 1000)
	if _, err := write(t, s, "small", "board", "a", 1000); err != nil {
		t.Fatal(err)
	}
	used := func() (n int64) {
		for id, l := range s.events {
			n += l.file.end + s.docsSize(id)
		}
		return n
	}
	for i := 0; i < 300; i++ {
		add(t, s, "large", "a", fmt.Sprint(i), 2000)
		if _, err := write(t, s, "large", "plan", "a", 2000); err != nil {
			t.Fatal(err)
		}
		if used() > max.bytes {
			t.Fatalf("%d bytes", used())
		}
	}
	// The project that takes the most gave the room.
	if got, _, _ := s.EventsAfter("small", 0, 10); len(got) != 1 {
		t.Fatal("the small project lost its event")
	}
	// Nothing older is left anywhere: refused, and what is there stays.
	if _, err := write(t, s, "third", "board", "b", 99_000); !errors.Is(err, ErrFull) {
		t.Fatalf("over the limit: %v", err)
	}
	for _, at := range [][2]string{{"small", "board"}, {"large", "plan"}} {
		if doc, err := s.Doc(at[0], at[1], 0); err != nil || doc.Rev == 0 {
			t.Fatalf("%v: %v %v", at, doc.Rev, err)
		}
	}
	// The number of all events.
	s.max.allEvents = 30
	for i := 0; i < 100; i++ {
		add(t, s, "third", "b", fmt.Sprint(i), 1)
		n := 0
		for _, l := range s.events {
			n += len(l.recs)
		}
		if n > 30 {
			t.Fatalf("%d events", n)
		}
	}
}

// Contents are on the disk: what the hub has of them in memory is small, however much there is.
func TestMemoryStaysSmallInLongUse(t *testing.T) {
	s := storeWith(t, t.TempDir(), defaultQuota)
	project(t, s, "p", "a")
	heap := func() uint64 {
		runtime.GC()
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		return m.HeapAlloc
	}
	before := heap()
	for i := 0; i < 400; i++ {
		add(t, s, "p", "a", fmt.Sprint(i), 100_000)
	}
	for i := 0; i < 60; i++ {
		if _, err := write(t, s, "p", "plan", "a", 400_000); err != nil {
			t.Fatal(err)
		}
	}
	after := heap()
	if onDisk := s.events["p"].file.end + s.docsSize("p"); onDisk < 60<<20 {
		t.Fatalf("only %d MB on the disk", onDisk>>20)
	}
	if after > before+(4<<20) {
		t.Fatalf("%d KB more in memory", (after-before)>>10)
	}
	page, last, err := s.EventsAfter("p", 0, 5000)
	if err != nil || last != 400 || len(page) < 2 || len(page) > 40 {
		t.Fatalf("a page of %d events, last %d: %v", len(page), last, err)
	}
	runtime.KeepAlive(s)
}

// What the hub wrote before it had limits: contents of any shape, every revision of the plan, more than now
// fits, and empty files of documents that were only asked for.
func TestDataFromBeforeOpens(t *testing.T) {
	dir := t.TempDir()
	s := storeWith(t, dir, defaultQuota)
	project(t, s, "p", "a")
	s.Close()
	var events, plan strings.Builder
	for i := 1; i <= 300; i++ {
		fmt.Fprintf(&events, `{"seq":%d,"at":5,"origin":"a","oid":"e%d","event":{"v":1,"c":"old"}}`+"\n", i, i)
		fmt.Fprintf(&plan, `{"rev":%d,"at":5,"by":"a","body":{"v":1,"c":"%d"}}`+"\n", i, i)
	}
	events.WriteString(`{"seq":301,"at":5,"ori`) // cut short by a crash
	for file, content := range map[string]string{"events/p.jsonl": events.String(), "docs/p/plan.jsonl": plan.String(), "docs/p/asked.jsonl": ""} {
		if err := os.WriteFile(filepath.Join(dir, file), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	max := defaultQuota
	max.eventBytes, max.docBytes, max.docs = 10_000, 10_000, 1
	s = storeWith(t, dir, max)
	// Opening drops nothing.
	if got, last, err := s.EventsAfter("p", 0, 5000); err != nil || len(got) != 300 || last != 300 || string(got[9].Event) != `{"v":1,"c":"old"}` {
		t.Fatalf("events: %d, last %d, %v", len(got), last, err)
	}
	if doc, err := s.Doc("p", "plan", 7); err != nil || string(doc.Body) != `{"v":1,"c":"7"}` {
		t.Fatalf("plan: %v %v", doc, err)
	}
	if hist, _ := s.History("p", "plan", 1000); len(hist) != 300 {
		t.Fatalf("history: %d", len(hist))
	}
	// And it goes on from there, within the limits.
	if r := add(t, s, "p", "a", "new", 10); r.Seq != 301 {
		t.Fatalf("the next event: %d", r.Seq)
	}
	if rev, err := write(t, s, "p", "plan", "a", 10); err != nil || rev != 301 {
		t.Fatalf("the next revision: %d %v", rev, err)
	}
	if e, d := s.events["p"].file.end, s.docsSize("p"); e > 10_000 || d > 10_000 {
		t.Fatalf("%d and %d bytes", e, d)
	}
}

func TestADeviceKeepsLittleInTheHubsMemory(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	// Streams: the oldest ends for a new one, those of others go on.
	other := owner.stream("")
	streams := []*sse{}
	for i := 0; i < maxStreams+2; i++ {
		s := node.stream("")
		s.next(t, "hello")
		streams = append(streams, s)
	}
	streams[0].ended(t)
	streams[1].ended(t)
	// Commands: a device's own fill only its own share.
	big := map[string]any{"box": map[string]any{"epk": node.jwk, "n": "AAAAAAAAAAAAAAAA", "c": strings.Repeat("Y2xv", 11_000)}}
	send := func(from, to *device, body any) (string, int) {
		env := from.sign(envelope.TypeCmd, to.kid, body, time.Minute)
		status, out := h.call("POST", "/v1/commands", from.token, map[string]any{"envelope": env})
		jti, _ := out["jti"].(string)
		return jti, status
	}
	jtis, last := []string{}, 0
	phone := h.phone(owner)
	for _, to := range []*device{owner, phone} {
		for last = 0; last != 429; {
			var jti string
			if jti, last = send(node, to, big); last == 202 {
				jtis = append(jtis, jti)
			} else if last != 429 {
				t.Fatalf("command %d: %d", len(jtis), last)
			}
		}
	}
	held := func() (n int) {
		h.srv.mu.Lock()
		defer h.srv.mu.Unlock()
		for _, c := range h.srv.commands {
			n += c.size
		}
		return n
	}
	if last != 429 || held() > maxCommandBytes || len(jtis) <= maxCommandQueue || len(jtis) == 2*maxCommandQueue {
		t.Fatalf("%d commands, then %d; %d bytes", len(jtis), last, held())
	}
	if _, status := send(owner, node, owner.box()); status != 202 {
		t.Fatalf("a command of another device: %d", status)
	}
	// Answered ones make room.
	if status, _ := h.call("POST", "/v1/commands/"+jtis[0]+"/result", owner.token, owner.result(jtis[0])); status != 200 {
		t.Fatalf("result: %d", status)
	}
	if _, status := send(node, phone, big); status != 202 {
		t.Fatalf("a command after an answer: %d", status)
	}
	for len(other.events) > 0 {
		if _, open := <-other.events; !open {
			t.Fatal("another device's stream ended")
		}
	}
	// Large requests at the same time. What is left is enough for a short answer.
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	left := maxHeld - h.held(node)
	h.srv.mu.Lock()
	q := &request{session: session{kid: node.kid}, held: left - 100_000}
	h.srv.requests[q] = struct{}{}
	h.srv.mu.Unlock()
	body := func(d *device) map[string]any {
		return map[string]any{"base": 0, "body": d.sealed("p", "doc:board", strings.Repeat("eHh4", 10_000))}
	}
	if status, _ := h.call("PUT", "/v1/projects/p/docs/board", node.token, body(node)); status != http.StatusTooManyRequests {
		t.Fatalf("too much at once: %d", status)
	}
	if status, _ := h.call("GET", "/v1/devices", node.token, nil); status != 200 {
		t.Fatalf("a small request: %d", status)
	}
	h.srv.mu.Lock()
	q.held = left - 1000
	h.srv.mu.Unlock()
	if status, _ := h.call("GET", "/v1/devices", node.token, nil); status != http.StatusTooManyRequests {
		t.Fatalf("a list with nothing left: %d", status)
	}
	if status, _ := h.call("PUT", "/v1/projects/p/docs/board", owner.token, body(owner)); status != 200 {
		t.Fatalf("another device: %d", status)
	}
	h.srv.mu.Lock()
	delete(h.srv.requests, q)
	h.srv.mu.Unlock()
	if status, _ := h.call("GET", "/v1/projects/p/docs/board", node.token, nil); status != 200 {
		t.Fatalf("when that is done: %d", status)
	}
}

func TestADeviceGivesNotWithoutEnd(t *testing.T) {
	s := storeWith(t, t.TempDir(), defaultQuota)
	project(t, s, "p", "a")
	project(t, s, "q", "a")
	old := []Grant{}
	for i := 0; i < maxGrantsOf; i++ {
		old = append(old, Grant{From: "a", To: fmt.Sprint(i), Key: "k"})
	}
	s.grants["p"] = append(old, Grant{From: "b", To: "a", Key: "k"})
	if err := s.PutGrants("p", []Grant{{From: "a", To: "b", Key: "new"}}); err != nil {
		t.Fatal(err)
	}
	if list := s.grants["p"]; len(list) != maxGrantsOf+1 || list[0].To != "1" || list[len(list)-1].Key != "new" {
		t.Fatalf("%d grants, first for %s", len(list), list[0].To)
	}
	if err := s.PutGrants("q", []Grant{{From: "a", To: "b", Key: "new"}}); !errors.Is(err, ErrFull) {
		t.Fatalf("more in another project: %v", err)
	}
	if err := s.PutGrants("q", []Grant{{From: "b", To: "a", Key: "new"}}); err != nil {
		t.Fatalf("another device: %v", err)
	}
}

func TestTheHubGoesOnFromWhatItKept(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.srv.store.max.events = 8
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	post := func(i int) {
		t.Helper()
		oid := fmt.Sprint("e", i)
		if status, out := h.call("POST", "/v1/projects/p/events", node.token, map[string]any{"events": []any{map[string]any{"oid": oid, "event": node.sealed("p", "event:"+oid, "eA")}}}); status != 200 || out["last"] != float64(i) {
			t.Fatalf("event %d: %d %v", i, status, out)
		}
	}
	for i := 1; i <= 30; i++ {
		post(i)
	}
	h = h.restart(owner, node)
	post(31)
	// A stream whose cursor is at one that is gone gets those that are there.
	stream := owner.stream("?projects=p&after=p:2")
	first := stream.next(t, "event")["seq"].(float64)
	if first < 20 {
		t.Fatalf("begins with %v", first)
	}
	for seq := first + 1; seq <= 31; seq++ {
		if got := stream.next(t, "event"); got["seq"] != seq {
			t.Fatalf("%v, not %v", got["seq"], seq)
		}
	}
}

func fileID(i int) string { return fmt.Sprintf("%032x", i) }

func TestADeviceHasItsShareOfTheFilesThatWait(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	h.call("PUT", "/v1/projects/q", owner.token, map[string]any{"name": "q"})
	put := func(d *device, project string, i int) int {
		status, _ := h.call("PUT", "/v1/projects/"+project+"/files/"+fileID(i), d.token, map[string]any{"n": "AAAAAAAAAAAAAAAA", "c": "Y2xvc2Vk"})
		return status
	}
	share := defaultQuota.filesOf
	if share >= defaultQuota.files || defaultQuota.fileBytesOf >= defaultQuota.fileBytes || defaultQuota.fileBytesOf < 6*maxFileBody {
		t.Fatal("a share is less than all, and holds a message of six images")
	}
	// Over all projects.
	for i := 0; i < share; i++ {
		if status := put(owner, []string{"p", "q"}[i%2], i); status != 200 {
			t.Fatalf("put %d: %d", i, status)
		}
	}
	full := func(when string) {
		t.Helper()
		for _, project := range []string{"p", "q"} {
			if status := put(owner, project, 1000); status != 507 {
				t.Fatalf("%s, one more in %s: %d", when, project, status)
			}
		}
	}
	full("with its share used up")
	if status := put(node, "p", 2000); status != 200 {
		t.Fatalf("another device: %d", status)
	}
	h = h.restart(owner, node)
	full("after a restart")
	if status := put(node, "p", 2001); status != 200 {
		t.Fatalf("another device after a restart: %d", status)
	}
	// An id is used once, whoever comes with it.
	if status := put(node, "p", 0); status != 409 {
		t.Fatalf("over another device's: %d", status)
	}
	// One that is taken gives its place back, to the one who sent it.
	h.call("DELETE", "/v1/projects/p/files/"+fileID(0), node.token, nil)
	if status := put(owner, "q", 3000); status != 200 {
		t.Fatalf("after one was taken: %d", status)
	}
	full("with that place used too")
	// So does a day.
	h.clock.add(25 * time.Hour)
	owner.login()
	if status := put(owner, "p", 4000); status != 200 {
		t.Fatalf("after a day: %d", status)
	}
}

func TestFilesHaveALimitInBytesOfADeviceAndOfAll(t *testing.T) {
	dir, now := t.TempDir(), time.Unix(1_800_000_000, 0)
	max := defaultQuota
	max.files, max.filesOf, max.fileBytes, max.fileBytesOf = 5, 4, 1000, 600
	s := storeWith(t, dir, max)
	project(t, s, "p", "a")
	put := func(by string, i, n int) error { return s.PutFile("p", fileID(i), by, text(n), now) }
	want := func(what string, got, want error) {
		t.Helper()
		if !errors.Is(got, want) || (want == ErrFull && errors.Is(got, errShare)) {
			t.Fatalf("%s: %v, not %v", what, got, want)
		}
	}
	// A text has two quotes around it.
	want("to its last byte", put("a", 1, 598), nil)
	want("a byte over its share", put("a", 2, 1), errShare)
	s.Close()
	s = storeWith(t, dir, max)
	want("a byte over its share after a restart", put("a", 2, 1), errShare)
	want("another device, up to all", put("b", 3, 398), nil)
	want("a byte over all", put("b", 4, 1), ErrFull)
	s.DropFile("p", fileID(1))
	for i := 5; i < 8; i++ {
		want("small ones", put("b", i, 1), nil)
	}
	want("more files than its share", put("b", 8, 1), errShare)
	want("the last of all", put("a", 9, 1), nil)
	want("more files than all", put("a", 10, 1), ErrFull)
}

// Files that waited when devices had no share: their names do not say whose they are.
func TestFilesFromBeforeAreTakenAndCountForAll(t *testing.T) {
	dir, now := t.TempDir(), time.Now()
	max := defaultQuota
	max.files, max.filesOf = 4, 2
	s := storeWith(t, dir, max)
	project(t, s, "p", "a")
	s.Close()
	if err := os.MkdirAll(filepath.Join(dir, "files", "p"), 0o700); err != nil {
		t.Fatal(err)
	}
	old := func(i int) string { return filepath.Join(dir, "files", "p", fileID(i)+".json") }
	for i := 1; i <= 3; i++ {
		if err := os.WriteFile(old(i), []byte(fmt.Sprintf(`{"n":"AAAAAAAAAAAAAAAA","c":"b2xk%d"}`, i)), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Chtimes(old(3), now, now.Add(-25*time.Hour)); err != nil {
		t.Fatal(err)
	}
	s = storeWith(t, dir, max)
	if raw, err := s.File("p", fileID(1), now); err != nil || string(raw) != `{"n":"AAAAAAAAAAAAAAAA","c":"b2xk1"}` {
		t.Fatalf("one from before: %s %v", raw, err)
	}
	if _, err := s.File("p", fileID(3), now); !errors.Is(err, errNotFound) {
		t.Fatalf("one past its day: %v", err)
	}
	if err := s.PutFile("p", fileID(1), "a", text(5), now); !errors.Is(err, ErrConflict) {
		t.Fatalf("over one from before: %v", err)
	}
	// They take nothing of a device's share, but their place in all.
	for i := 11; i <= 12; i++ {
		if err := s.PutFile("p", fileID(i), "a", text(5), now); err != nil {
			t.Fatalf("beside them: %v", err)
		}
	}
	if err := s.PutFile("p", fileID(13), "b", text(5), now); !errors.Is(err, ErrFull) || errors.Is(err, errShare) {
		t.Fatalf("over all: %v", err)
	}
	if _, err := os.Stat(old(3)); !os.IsNotExist(err) {
		t.Fatalf("one past its day is still on the disk: %v", err)
	}
	s.DropFile("p", fileID(1))
	if _, err := os.Stat(old(1)); !os.IsNotExist(err) {
		t.Fatalf("one that was taken is still on the disk: %v", err)
	}
	if err := s.PutFile("p", fileID(13), "b", text(5), now); err != nil {
		t.Fatalf("in its place: %v", err)
	}
}
