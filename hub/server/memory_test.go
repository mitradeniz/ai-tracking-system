package server

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"runtime"
	"runtime/debug"
	"strings"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

func heap() int64 {
	runtime.GC()
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return int64(m.HeapAlloc)
}

func (h *hub) project(by *device, id string) {
	h.t.Helper()
	if status, out := h.call("PUT", "/v1/projects/"+id, by.token, map[string]any{"name": id}); status != 201 {
		h.t.Fatalf("project: %d %v", status, out)
	}
}

// post sends n events of about so many bytes, numbered from "from".
func (d *device) post(project string, from, n, size int) {
	d.h.t.Helper()
	content := strings.Repeat("eHh4", size/4)
	for n > 0 {
		events := []any{}
		for ; n > 0 && len(events) < 200 && len(events)*size < 3<<20; n-- {
			oid := fmt.Sprint(from)
			events = append(events, map[string]any{"oid": oid, "event": d.sealed(project, "event:"+oid, content)})
			from++
		}
		if status, out := d.h.call("POST", "/v1/projects/"+project+"/events", d.token, map[string]any{"events": events}); status != 200 {
			d.h.t.Fatalf("events: %d %v", status, out)
		}
	}
}

// opens a stream that is read only as the test reads it, with little room for it on the way.
func (d *device) opens(query string) net.Conn {
	d.h.t.Helper()
	conn, err := net.Dial("tcp", d.h.http.Listener.Addr().String())
	if err != nil {
		d.h.t.Fatal(err)
	}
	d.h.t.Cleanup(func() { conn.Close() })
	_ = conn.(*net.TCPConn).SetReadBuffer(16 << 10)
	had := d.h.open(d)
	fmt.Fprintf(conn, "GET /v1/stream%s HTTP/1.1\r\nHost: hub\r\nAuthorization: Bearer %s\r\n\r\n", query, d.token)
	d.h.until("the stream is open", func() bool { return d.h.open(d) > had })
	return conn
}

// open counts a device's streams.
func (h *hub) open(d *device) int {
	h.srv.mu.Lock()
	defer h.srv.mu.Unlock()
	return len(h.srv.streams[d.kid])
}

func (h *hub) until(what string, is func() bool) {
	h.t.Helper()
	for end := time.Now().Add(20 * time.Second); !is(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			h.t.Fatalf("not so after 20 s: %s", what)
		}
	}
}

// held is what the hub counts for a device.
func (h *hub) held(d *device) (n int64) {
	h.srv.mu.Lock()
	defer h.srv.mu.Unlock()
	for q := range h.srv.requests {
		if q.kid == d.kid {
			n += q.held
		}
	}
	return n
}

// slow reads a connection a little at a time.
type slow struct {
	net.Conn
	each int
	wait time.Duration
}

func (s slow) Read(p []byte) (int, error) {
	time.Sleep(s.wait)
	return s.Conn.Read(p[:min(len(p), s.each)])
}

// numbers reads the numbers of a project's events from a stream until "last", and fails at a gap, a second one or
// the stream's end.
func numbers(t *testing.T, conn io.Reader, project string, after, last int64) {
	t.Helper()
	res, err := http.ReadResponse(bufio.NewReaderSize(conn, 16<<10), nil)
	if err != nil || res.StatusCode != 200 {
		t.Errorf("%s: %v %v", project, res, err)
		return
	}
	r, name := bufio.NewReaderSize(res.Body, 256<<10), ""
	for after < last {
		line, err := r.ReadString('\n')
		if err != nil {
			t.Errorf("%s: the stream ended after event %d: %v", project, after, err)
			return
		}
		if rest, ok := strings.CutPrefix(line, "event: "); ok {
			name = strings.TrimSpace(rest)
		}
		rest, ok := strings.CutPrefix(line, "data: ")
		if !ok || name != "event" {
			continue
		}
		var e struct {
			Project string
			Seq     int64
			Event   json.RawMessage
		}
		if err := json.Unmarshal([]byte(rest), &e); err != nil {
			t.Errorf("%s: %v", project, err)
			return
		}
		if e.Project != project {
			continue
		}
		if e.Seq != after+1 || len(e.Event) == 0 {
			t.Errorf("%s: event %d after %d", project, e.Seq, after)
			return
		}
		after = e.Seq
	}
}

// Eight streams of one device, one for each of its projects, that nobody reads: what happens in the projects
// stays on the disk, and the others go on.
func TestStreamsThatNobodyReadsKeepNoEvents(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	const each, size = 60, 120_000
	for i := 0; i < maxStreams; i++ {
		h.project(owner, fmt.Sprint("p", i))
	}
	before := heap()
	for i := 0; i < maxStreams; i++ {
		phone.opens(fmt.Sprint("?projects=p", i))
	}
	reading := node.opens("?projects=p7")
	read := make(chan struct{})
	go func() {
		defer close(read)
		numbers(t, reading, "p7", 0, each)
	}()
	for i := 0; i < maxStreams; i++ {
		node.post(fmt.Sprint("p", i), 0, each, size)
	}
	<-read
	if n := h.open(phone); n != maxStreams {
		t.Fatalf("%d streams are open", n)
	}
	more, held := heap()-before, h.held(phone)
	if most := int64(maxStreams * streamHeld); more > most || held != most {
		t.Fatalf("%d KB more in memory for %d MB of events; %d KB counted, not %d", more>>10, maxStreams*each*size>>20, held>>10, most>>10)
	}
}

// What the hub does not have elsewhere waits in memory, but only so much of it, and it is counted.
func TestWhatWaitsForAStreamHasALimit(t *testing.T) {
	t.Parallel()
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.project(owner, "p")
	reading := owner.stream("")
	node.opens("?projects=p")
	h.srv.mu.Lock()
	var stalled *subscriber
	for sub := range h.srv.streams[node.kid] {
		stalled = sub
	}
	h.srv.mu.Unlock()
	big := json.RawMessage(`"` + strings.Repeat("x", 60_000) + `"`)
	told := 0
	for ended := false; !ended; told++ {
		if told > 500 {
			t.Fatal("it goes on")
		}
		h.srv.broadcast("p", event{name: "doc", data: big})
		h.srv.mu.Lock()
		ended = stalled.q.ended
		held, waits := stalled.q.held, stalled.going
		for _, m := range stalled.waiting {
			waits += m.size()
		}
		h.srv.mu.Unlock()
		if held > streamHeld+maxWaiting || held != int64(streamHeld+waits) {
			t.Fatalf("%d KB counted, %d KB wait", held>>10, waits>>10)
		}
		reading.next(t, "doc")
	}
	if told < maxWaiting/61_000 {
		t.Fatalf("it ended after %d", told)
	}
	// It comes back, and has what it needs.
	h.until("the stream is over", func() bool { return h.open(node) == 0 })
	if n := h.held(node); n != 0 {
		t.Fatalf("%d bytes are still counted", n)
	}
	back := node.stream("?projects=p")
	back.next(t, "hello")
	h.srv.broadcast("p", event{name: "doc", data: map[string]any{"rev": 7}})
	if back.next(t, "doc")["rev"] != 7.0 {
		t.Fatal("another one")
	}
}

// A phone that stops for a while and then reads slowly has every event in the end, once and in order; another
// device has them at once.
func TestASlowPhoneMissesNothing(t *testing.T) {
	t.Parallel()
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	h.project(owner, "p")
	node.post("p", 0, 5, 100)
	const last = 705 // more than the 512 that a stream once let wait, and what is on its way
	slowly := phone.opens("?after=p:2")
	quick := owner.opens("")
	done := make(chan bool, 2)
	go func() {
		numbers(t, quick, "p", 5, last)
		done <- true
	}()
	node.post("p", 5, last-5, 8_000)
	<-done
	go func() {
		numbers(t, slow{slowly, 16 << 10, time.Millisecond}, "p", 2, last)
		done <- true
	}()
	<-done
}

// Slow is not dead: a stream that is read a little at a time stays longer than a piece of it may take. One that
// is not read at all ends, and its device goes on from where it was.
func TestAStreamThatIsNotReadEnds(t *testing.T) {
	t.Parallel()
	h := newHub(t, t.TempDir(), nil)
	h.srv.stall = time.Second
	owner, node := pair(t, h)
	phone := h.phone(owner)
	h.project(owner, "p")
	node.post("p", 0, 60, 60_000)
	began := time.Now()
	slowly := owner.opens("?after=p:0")
	phone.opens("?after=p:0")
	read := make(chan time.Duration, 1)
	go func() {
		numbers(t, slow{slowly, 16 << 10, 8 * time.Millisecond}, "p", 0, 60)
		read <- time.Since(began)
	}()
	h.until("the stream that nobody reads is over", func() bool { return h.open(phone) == 0 })
	if h.srv.Online(phone.kid) || h.held(phone) != 0 {
		t.Fatal("something of it is left")
	}
	if took := <-read; took < 3*h.srv.stall/2 {
		t.Fatalf("read in %s: this shows nothing", took)
	}
	numbers(t, phone.opens("?after=p:3"), "p", 3, 60)
}

// timed is a connection that notes the time it is given.
type timed struct {
	nobody
	until  time.Time
	pieces int
	t      *testing.T
}

func (c *timed) SetWriteDeadline(until time.Time) error { c.until = until; return nil }
func (c *timed) Flush()                                 {}
func (c *timed) Write(p []byte) (int, error) {
	if len(p) > 16<<10 || c.until.IsZero() {
		c.t.Errorf("%d bytes until %s", len(p), c.until)
	}
	c.until = time.Time{}
	c.pieces++
	return c.nobody.Write(p)
}

// The largest message is not one write that a slow connection has to take in time, and nothing gives a stream more
// time that is over.
func TestEachPieceOfAStreamHasItsTime(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	c := &timed{t: t}
	q := &request{session: session{exp: h.clock.now().Add(time.Hour)}, rc: http.NewResponseController(c), done: make(chan struct{})}
	out := streamWriter{h.srv, q, c}
	if !out.send(message{"event", make([]byte, maxEventBytes)}) || c.pieces < 8 || c.size < maxEventBytes {
		t.Fatalf("%d bytes in %d pieces", c.size, c.pieces)
	}
	h.srv.mu.Lock()
	q.end()
	h.srv.mu.Unlock()
	sent := c.size
	if out.send(message{"event", []byte("{}")}) || c.size != sent || time.Until(c.until) > endGrace {
		t.Fatalf("it goes on until %s", c.until)
	}
}

// Whoever is slow with its answers does not lose the others' commands: they come in their order, and one that has
// its answer, or is too old, does not come any more.
func TestCommandsWaitWhereTheyAre(t *testing.T) {
	t.Parallel()
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	send := func(ttl time.Duration) string {
		status, out := h.call("POST", "/v1/commands", owner.token, map[string]any{"envelope": owner.sign(envelope.TypeCmd, node.kid, owner.box(), ttl)})
		if status != 202 {
			t.Fatalf("command: %d %v", status, out)
		}
		return out["jti"].(string)
	}
	jtiOf := func(e map[string]any) string {
		raw, _ := json.Marshal(e["envelope"])
		var env envelope.Envelope
		_ = json.Unmarshal(raw, &env)
		p, err := env.Peek()
		if err != nil {
			t.Fatal(err)
		}
		return p.Jti
	}
	short, answered := send(10*time.Second), send(time.Minute)
	want := []string{}
	for i := 0; i < 20; i++ {
		want = append(want, send(time.Minute))
	}
	if status, _ := h.call("POST", "/v1/commands/"+answered+"/result", node.token, node.result(answered)); status != 200 {
		t.Fatalf("result: %d", status)
	}
	h.clock.add(11 * time.Second)
	_ = short
	s := node.stream("")
	s.next(t, "hello")
	for i := 0; i < 5; i++ {
		want = append(want, send(time.Minute))
	}
	for i, jti := range want {
		if got := jtiOf(s.next(t, "command")); got != jti {
			t.Fatalf("command %d is another one", i)
		}
	}
}

// Events that come while streams open are in each of them once.
func TestAStreamBeginsWithoutAGap(t *testing.T) {
	t.Parallel()
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.project(owner, "p")
	node.post("p", 0, 3, 100)
	posted := make(chan struct{})
	go func() {
		defer close(posted)
		for i := 3; i < 63; i++ {
			node.post("p", i, 1, 100)
		}
	}()
	for i := 0; i < maxStreams-1; i++ {
		numbers(t, owner.opens("?after=p:1"), "p", 1, 63)
	}
	<-posted
	// A cursor from another hub, or from before this one lost its data: what comes from now on.
	ahead := owner.stream("?after=p:900,none:4")
	ahead.next(t, "hello")
	node.post("p", 63, 1, 100)
	if seq := ahead.next(t, "event")["seq"]; seq != 64.0 {
		t.Fatalf("event %v", seq)
	}
	h.project(owner, "none")
	only := owner.stream("?projects=p")
	only.next(t, "hello")
	node.post("none", 0, 1, 100)
	node.post("p", 64, 1, 100)
	if e := only.next(t, "event"); e["project"] != "p" || e["seq"] != 65.0 {
		t.Fatalf("not asked for: %v", e)
	}
	if e := ahead.next(t, "event"); e["seq"] != 1.0 || e["project"] != "none" {
		t.Fatalf("a new project: %v", e)
	}
}

// A gap that nobody knows of is worse than a stream that ends.
func TestAStreamEndsWhenItsEventsCannotBeRead(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.project(owner, "p")
	s := owner.stream("")
	s.next(t, "hello")
	node.post("p", 0, 1, 100)
	s.next(t, "event")
	h.srv.store.mu.Lock()
	h.srv.store.events["p"].recs[0].n = 1 << 30
	h.srv.store.mu.Unlock()
	owner.stream("?after=p:0").ended(t)
}

type nobody struct {
	header http.Header
	status int
	size   int
}

func (n *nobody) Header() http.Header         { return n.header }
func (n *nobody) WriteHeader(status int)      { n.status = status }
func (n *nobody) Write(p []byte) (int, error) { n.size += len(p); return len(p), nil }

// takes makes a request without a connection and measures the most that the hub has in memory for it at once: how
// many times the body, or the answer. It counts "copies" times.
func (d *device) takes(method, path string, body []byte) (status, size int, times float64) {
	defer debug.SetGCPercent(debug.SetGCPercent(2))
	r, _ := http.NewRequest(method, "http://hub"+path, bytes.NewReader(body))
	r.Header.Set("Authorization", "Bearer "+d.token)
	w := &nobody{header: http.Header{}}
	before := heap()
	stop, most := make(chan struct{}), make(chan int64)
	go func() {
		var m runtime.MemStats
		peak := int64(0)
		for {
			select {
			case <-stop:
				most <- peak
				return
			case <-time.After(100 * time.Microsecond):
				runtime.ReadMemStats(&m)
				peak = max(peak, int64(m.HeapAlloc)-before)
			}
		}
	}()
	d.h.http.Config.Handler.ServeHTTP(w, r)
	close(stop)
	size, times = max(len(body), w.size), float64(<-most)
	// The test's own copy was there before, and stays: gone in between, it would hide one of the hub's.
	runtime.KeepAlive(body)
	return w.status, size, times / float64(size)
}

// What is counted, and once more for the collector, which is not always there at once.
const counted = copies + 1.5

// What the hub counts for a request is what it takes: the most it has in memory at once, as measured, is no more
// than so many times the body, or the answer.
func TestARequestTakesWhatIsCountedForIt(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	h.project(owner, "p")
	measure := func(what, method, path string, value any) {
		t.Helper()
		body := []byte{}
		if value != nil {
			body, _ = json.Marshal(value)
		}
		status, size, times := owner.takes(method, path, body)
		if status != 200 || size < 1<<20 {
			t.Fatalf("%s: %d with %d bytes", what, status, size)
		}
		if times > counted {
			t.Errorf("%s: %.1f times its %d KB in memory, counted %d times", what, times, size>>10, copies)
		}
	}
	big := strings.Repeat("eHh4", 3<<18)
	measure("saving a document", "PUT", "/v1/projects/p/docs/board", map[string]any{"base": 0, "body": owner.sealed("p", "doc:board", big)})
	measure("reading a document", "GET", "/v1/projects/p/docs/board", nil)
	measure("saving a file", "PUT", "/v1/projects/p/files/"+fileID(1), map[string]any{"n": "AAAAAAAAAAAAAAAA", "c": big})
	measure("reading a file", "GET", "/v1/projects/p/files/"+fileID(1), nil)
	events := []any{}
	for i := 0; i < 30; i++ {
		events = append(events, map[string]any{"oid": fmt.Sprint(i), "event": owner.sealed("p", "event:"+fmt.Sprint(i), big[:120_000])})
	}
	measure("saving events", "POST", "/v1/projects/p/events", map[string]any{"events": events})
	measure("reading events", "GET", "/v1/projects/p/events", nil)
}

// A device whose streams are full can still send the largest document, and no second one beside it.
func TestADevicesRequestsAndStreamsAreCountedTogether(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.project(owner, "p")
	for i := 0; i < maxStreams; i++ {
		node.opens("")
	}
	h.srv.mu.Lock()
	for sub := range h.srv.streams[node.kid] {
		sub.q.held = streamHeld + maxWaiting
	}
	h.srv.mu.Unlock()
	put := func(name string, size int64) func() int {
		return node.begun(t, "PUT", "/v1/projects/p/docs/"+name, map[string]any{"base": 0, "body": node.sealed("p", "doc:"+name, strings.Repeat("eHh4", int(size/4)))})
	}
	first := put("board", maxDocBody-1000)
	h.until("the large one is counted", func() bool { return h.held(node) > copies*(maxDocBody-2000) })
	if status := put("manager", maxDocBody-1000)(); status != http.StatusTooManyRequests {
		t.Fatalf("a second large one: %d", status)
	}
	if status := put("small", 1000)(); status != 200 {
		t.Fatalf("a small one: %d", status)
	}
	if status := first(); status != 200 {
		t.Fatalf("the large one: %d", status)
	}
}

// A request that says it is larger than it may be gets no room for that.
func TestALengthIsNotBelieved(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	h.project(owner, "p")
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	for _, length := range []string{"99999999999", fmt.Sprint(maxBody + 1), "10"} {
		conn, err := net.Dial("tcp", h.http.Listener.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		fmt.Fprintf(conn, "PUT /v1/projects/p HTTP/1.1\r\nHost: hub\r\nAuthorization: Bearer %s\r\nContent-Length: %s\r\n\r\n", owner.token, length)
		body := []byte(`{"name":"q"`)
		if length != "10" {
			body = append(body, bytes.Repeat([]byte(" "), maxBody+1-len(body))...)
		} else {
			body = body[:5]
		}
		_, _ = conn.Write(body)
		if length == "10" {
			_ = conn.(*net.TCPConn).CloseWrite()
		}
		_ = conn.SetReadDeadline(time.Now().Add(10 * time.Second))
		res, err := http.ReadResponse(bufio.NewReader(conn), nil)
		want := http.StatusRequestEntityTooLarge
		if length == "10" {
			want = http.StatusBadRequest
		}
		if err != nil || res.StatusCode != want {
			t.Fatalf("a length of %s: %v %v", length, res, err)
		}
		conn.Close()
	}
	runtime.ReadMemStats(&after)
	if took := after.TotalAlloc - before.TotalAlloc; took > 16<<20 {
		t.Fatalf("it took %d MB", took>>20)
	}
}
