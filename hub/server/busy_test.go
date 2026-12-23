package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// disk puts "wait" in front of each time the hub waits for the disk. Not for tests that run in parallel.
func disk(t *testing.T, wait func(file string)) {
	t.Helper()
	before := syncFile
	syncFile = func(f *os.File) error {
		wait(f.Name())
		return before(f)
	}
	t.Cleanup(func() { syncFile = before })
}

func batch(d *device, project, prefix string, n int) map[string]any {
	events := make([]any, n)
	for i := range events {
		oid := fmt.Sprint(prefix, i)
		events[i] = map[string]any{"oid": oid, "event": d.sealed(project, "event:"+oid, "eA")}
	}
	return map[string]any{"events": events}
}

// answers sends a request that may take its time, and tells its status later.
func (d *device) answers(method, path string, body any) chan int {
	raw, err := json.Marshal(body)
	if err != nil {
		d.h.t.Fatal(err)
	}
	req, _ := http.NewRequest(method, d.h.http.URL+path, bytes.NewReader(raw))
	req.Header.Set("Authorization", "Bearer "+d.token)
	status := make(chan int, 1)
	go func() {
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			status <- 0 // its connection was ended
			return
		}
		res.Body.Close()
		status <- res.StatusCode
	}()
	return status
}

func within(t *testing.T, what string, of time.Duration, status chan int) int {
	t.Helper()
	select {
	case s := <-status:
		return s
	case <-time.After(of):
		t.Fatalf("%s: no answer in %s", what, of)
		return 0
	}
}

// The disk stands still in the middle of what a device has the hub write, and more of it waits: the device is
// taken out all the same, at once, and of what waited nothing is saved.
func TestADeviceGoesWhileTheHubWritesForIt(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	phone, laptop := h.phone(owner), h.joins(owner, "node")
	h.project(owner, "p")
	stream := phone.stream("")
	stream.next(t, "hello")

	writing, goOn := make(chan struct{}, 100), make(chan struct{})
	release := sync.OnceFunc(func() { close(goOn) })
	disk(t, func(file string) {
		if strings.Contains(file, string(filepath.Separator)+"events"+string(filepath.Separator)) {
			writing <- struct{}{}
			<-goOn
		}
	})
	t.Cleanup(release)
	begun := []chan int{phone.answers("POST", "/v1/projects/p/events", batch(phone, "p", "first", 10))}
	<-writing
	for i := 0; i < 20; i++ {
		begun = append(begun, phone.answers("POST", "/v1/projects/p/events", batch(phone, "p", fmt.Sprint("more", i, "-"), 10)))
	}
	grant := phone.record(envelope.RecordGrant, map[string]any{"project": "p", "key": "k", "to": owner.kid, "box": phone.box()["box"]})
	begun = append(begun, phone.answers("POST", "/v1/projects/p/keys", map[string]any{"grants": []any{grant}}))
	h.until("the requests have come", func() bool {
		h.srv.mu.Lock()
		defer h.srv.mu.Unlock()
		n := 0
		for q := range h.srv.requests {
			if q.kid == phone.kid && q.held > 0 {
				n++
			}
		}
		return n >= len(begun)
	})

	began := time.Now()
	revocation := map[string]any{"envelope": owner.sign(envelope.TypeRevoke, "*", map[string]any{"kid": phone.kid}, time.Minute)}
	if status := within(t, "revoking", 5*time.Second, owner.answers("POST", "/v1/devices/revoke", revocation)); status != 200 {
		t.Fatalf("revoke: %d", status)
	}
	t.Logf("taken out in %s", time.Since(began))
	stream.ended(t)
	// Letting one in does not wait either, nor does looking at the list.
	newcomer := h.newDevice()
	newcomer.register("app", "")
	trust := map[string]any{"envelope": laptop.sign(envelope.TypeTrust, "*", map[string]any{"device": map[string]any{"kid": newcomer.kid, "name": "new", "kind": "app", "jwk": newcomer.jwk}}, time.Minute)}
	if status := within(t, "approving", 5*time.Second, laptop.answers("POST", "/v1/devices/approve", trust)); status != 200 {
		t.Fatalf("approve: %d", status)
	}
	if status := within(t, "the list", 5*time.Second, laptop.answers("GET", "/v1/devices", nil)); status != 200 {
		t.Fatalf("devices: %d", status)
	}

	release()
	for i, status := range begun {
		if got := within(t, "a request of the device", 10*time.Second, status); i > 0 && got == 200 {
			t.Errorf("request %d of a device that is out was done", i)
		}
	}
	// What was on its way to the disk may be there; nothing that waited.
	recs, _, err := h.srv.store.EventsAfter("p", 0, 1000)
	if err != nil || len(recs) > 10 {
		t.Fatalf("%d events, %v", len(recs), err)
	}
	for _, r := range recs {
		if !strings.HasPrefix(r.Oid, "first") {
			t.Fatalf("%s was saved", r.Oid)
		}
	}
	if grants, _ := h.srv.store.Grants("p", func(Grant) bool { return true }); len(grants) != 0 {
		t.Fatalf("%d keys were saved", len(grants))
	}
}

// Each time the disk is waited for takes long, and a device sends as much as it can.
func TestADeviceGoesSoonUnderLoad(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	phone := h.phone(owner)
	h.project(owner, "p")
	const slow = 20 * time.Millisecond
	disk(t, func(string) { time.Sleep(slow) })
	var sent atomic.Int64
	var all sync.WaitGroup
	for w := 0; w < 20; w++ {
		all.Add(1)
		bodies := make([]map[string]any, 200)
		go func() {
			defer all.Done()
			for i := range bodies {
				if status := <-phone.answers("POST", "/v1/projects/p/events", batch(phone, "p", fmt.Sprint(w, "-", i, "-"), 20)); status != 200 {
					return
				}
				sent.Add(1)
			}
		}()
	}
	h.until("much is written", func() bool { return sent.Load() > 10 })
	began := time.Now()
	if status, out := owner.revoke(phone.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	// The devices, then the log: two or three times the disk, whatever waits. Were it once for each event, it would be
	// seconds.
	if took := time.Since(began); took > 3*time.Second {
		t.Fatalf("taking it out took %s", took)
	} else {
		t.Logf("taken out in %s, after %d requests", took, sent.Load())
	}
	all.Wait()
}

func TestARequestsEventsAreOneWrite(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	h.project(owner, "p")
	var waits atomic.Int64
	disk(t, func(file string) {
		if strings.HasSuffix(file, "p.jsonl") {
			waits.Add(1)
		}
	})
	events := batch(owner, "p", "e", maxEventsBatch)
	if status, out := h.call("POST", "/v1/projects/p/events", owner.token, events); status != 200 || out["accepted"] != float64(maxEventsBatch) || out["last"] != float64(maxEventsBatch) {
		t.Fatalf("events: %d %v", status, out)
	}
	if n := waits.Load(); n != 1 {
		t.Fatalf("the disk was waited for %d times", n)
	}
	// Sent again none is new, and nothing is written. One that stands twice in a request is one event.
	twice := batch(owner, "p", "x", 1)["events"].([]any)[0]
	if _, out := h.call("POST", "/v1/projects/p/events", owner.token, events); out["accepted"] != float64(0) || waits.Load() != 1 {
		t.Fatalf("again: %v, %d waits", out, waits.Load())
	}
	if _, out := h.call("POST", "/v1/projects/p/events", owner.token, map[string]any{"events": []any{twice, twice}}); out["accepted"] != float64(1) || out["last"] != float64(maxEventsBatch+1) {
		t.Fatalf("twice in one: %v", out)
	}
	recs, last, err := h.srv.store.EventsAfter("p", 0, 5000)
	if err != nil || len(recs) != maxEventsBatch+1 || last != maxEventsBatch+1 {
		t.Fatalf("%d events, last %d, %v", len(recs), last, err)
	}
	for i, r := range recs {
		want := fmt.Sprint("e", i)
		if i == maxEventsBatch {
			want = "x0"
		}
		if r.Seq != int64(i+1) || r.Oid != want || !strings.Contains(string(r.Event), `"sig"`) {
			t.Fatalf("event %d: %d %s %s", i, r.Seq, r.Oid, r.Event)
		}
	}
}

// A crash in the middle of a write leaves any part of it on the disk: cut short anywhere, or with holes in it. The
// hub starts, has everything from before, and takes the same events again.
func TestACrashWhileEventsAreWrittenLosesNoneFromBefore(t *testing.T) {
	dir := t.TempDir()
	s := storeWith(t, dir, defaultQuota)
	project(t, s, "p", "a")
	many := func(prefix string, n, size int) []NewEvent {
		out := make([]NewEvent, n)
		for i := range out {
			out[i] = NewEvent{Oid: fmt.Sprint(prefix, i), Event: text(size)}
		}
		return out
	}
	save := func(events []NewEvent) {
		t.Helper()
		if got, _, err := s.AppendEvents("p", "a", events, 1); err != nil || len(got) != len(events) {
			t.Fatalf("%d of %d: %v", len(got), len(events), err)
		}
	}
	save(many("one", 1, 50))
	save(many("old", 5, 700))
	file := s.eventsPath("p")
	before, _ := os.ReadFile(file)
	last := many("new", 12, 1500)
	save(last)
	whole, _ := os.ReadFile(file)

	// opens the hub's data with this file, and tells how many events are there: all in order and whole.
	opens := func(raw []byte) (*Store, int, error) {
		t.Helper()
		d := t.TempDir()
		for _, f := range []string{"devices.json", "projects.json"} {
			b, err := os.ReadFile(filepath.Join(dir, f))
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(d, f), b, 0o600); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.MkdirAll(filepath.Join(d, "events"), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(d, "events", "p.jsonl"), raw, 0o600); err != nil {
			t.Fatal(err)
		}
		s, err := OpenStore(d)
		if err != nil {
			return nil, 0, err
		}
		recs, _, err := s.EventsAfter("p", 0, 100)
		if err != nil {
			t.Fatal(err)
		}
		for i, r := range recs {
			if r.Seq != int64(i+1) {
				t.Fatalf("event %d is number %d", i+1, r.Seq)
			}
		}
		return s, len(recs), nil
	}
	check := func(what string, raw []byte) {
		t.Helper()
		s, n, err := opens(raw)
		if err != nil {
			t.Fatalf("%s: the hub does not start: %v", what, err)
		}
		defer s.Close()
		if n < 6 {
			t.Fatalf("%s: %d events, 6 were saved before", what, n)
		}
		added, seq, err := s.AppendEvents("p", "a", last, 1)
		if err != nil || seq != 18 || len(added) != 18-n {
			t.Fatalf("%s: sent again %d were new, last %d: %v", what, len(added), seq, err)
		}
		// Sound again: it opens once more, with everything.
		fixed, err := os.ReadFile(s.eventsPath("p"))
		if err != nil {
			t.Fatal(err)
		}
		again, n, err := opens(fixed)
		if err != nil || n != 18 {
			t.Fatalf("%s: afterwards %d events: %v", what, n, err)
		}
		again.Close()
	}
	for cut := len(before); cut <= len(whole); cut += 173 {
		check(fmt.Sprintf("cut at %d", cut), whole[:cut])
	}
	const page = 1024
	for at := len(before); at < len(whole); at += page {
		holed := append([]byte{}, whole...)
		clear(holed[at:min(at+page, len(holed))])
		check(fmt.Sprintf("a hole at %d", at), holed)
		check(fmt.Sprintf("a hole at %d, and cut", at), holed[:len(holed)-700])
	}
	nothing := append([]byte{}, whole...)
	clear(nothing[len(before):])
	check("only holes", nothing)

	// Damage in what was saved is no crash's: the hub says so and throws nothing away.
	for _, at := range []int{10, bytes.IndexByte(before, '\n') + 20, len(before) - 20} {
		broken := append([]byte{}, whole...)
		clear(broken[at : at+5])
		if s, n, err := opens(broken); err == nil {
			s.Close()
			t.Fatalf("damage at %d: %d events are left and nobody is told", at, n)
		}
	}
}

func TestADeviceSendsNotAnyNumberOfEvents(t *testing.T) {
	h := newHubWith(t, t.TempDir(), nil, 0)
	owner, node := pair(t, h)
	h.project(owner, "p")
	send := func(d *device, n int) int {
		status, _ := h.call("POST", "/v1/projects/p/events", d.token, batch(d, "p", fmt.Sprint(texts.Add(1), "-"), n))
		return status
	}
	for i := 0; i < 12; i++ {
		if status := send(owner, 500); status != 200 {
			t.Fatalf("request %d: %d", i+1, status)
		}
	}
	if status := send(owner, 1); status != http.StatusTooManyRequests {
		t.Fatalf("one more: %d", status)
	}
	if status := send(node, 500); status != 200 {
		t.Fatalf("another device: %d", status)
	}
	// Everything else goes on for the device, and the events too after a while.
	if status, _ := h.call("GET", "/v1/devices", owner.token, nil); status != 200 {
		t.Fatalf("the devices: %d", status)
	}
	h.clock.add(10 * time.Second)
	if status := send(owner, 500); status != 200 {
		t.Fatalf("ten seconds later: %d", status)
	}
	if status := send(owner, 1); status != http.StatusTooManyRequests {
		t.Fatalf("and one more: %d", status)
	}
}

// A request larger than what a quarter leaves free fits all the same, and nothing goes over the limit.
func TestALargeRequestStaysWithinTheRoom(t *testing.T) {
	max := defaultQuota
	max.events, max.eventBytes = 10, 20_000
	s := storeWith(t, t.TempDir(), max)
	project(t, s, "p", "a")
	for round := 0; round < 20; round++ {
		events := make([]NewEvent, 8)
		for i := range events {
			events[i] = NewEvent{Oid: fmt.Sprint(round, "-", i), Event: text(1000)}
		}
		if added, _, err := s.AppendEvents("p", "a", events, 1); err != nil || len(added) != 8 {
			t.Fatalf("round %d: %d %v", round, len(added), err)
		}
		if l := s.events["p"]; len(l.recs) > max.events || l.file.end > max.eventBytes {
			t.Fatalf("round %d: %d events, %d bytes", round, len(l.recs), l.file.end)
		}
	}
	s.max.allEvents = 5
	if _, _, err := s.AppendEvents("p", "a", []NewEvent{{Oid: "1", Event: text(1)}, {Oid: "2", Event: text(1)}, {Oid: "3", Event: text(1)}, {Oid: "4", Event: text(1)}, {Oid: "5", Event: text(1)}}, 1); !errors.Is(err, ErrFull) {
		t.Fatalf("more than all together: %v", err)
	}
}
