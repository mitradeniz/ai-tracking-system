package server

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// aKey is whether the disk is waited for because of a project's keys.
func aKey(file string) bool {
	return strings.Contains(file, string(filepath.Separator)+"keys") && !strings.HasSuffix(file, "keys")
}

func keyTo(from *device, project, key string, to *device) map[string]any {
	return map[string]any{"grants": []any{from.record(envelope.RecordGrant, map[string]any{"project": project, "key": key, "to": to.kid, "box": from.box()["box"]})}}
}

// theMost gives a device as many keys as it may give, each as large as may be: 40 for itself in each of 100 projects.
func (h *hub) theMost(d *device) {
	h.t.Helper()
	s := h.srv.store
	for p := 0; p < 100; p++ {
		id, grants := fmt.Sprint("its-", p), []Grant{}
		if _, _, err := s.PutProject(id, id, d.kid, 1); err != nil {
			h.t.Fatal(err)
		}
		for k := 0; k < maxGrantsOf/100; k++ {
			grants = append(grants, Grant{From: d.kid, To: d.kid, Key: fmt.Sprint("k", k), Record: envelope.Envelope{V: 1, Kid: d.kid, Payload: strings.Repeat("A", maxGrantBytes)}})
		}
		if err := s.PutGrants(id, grants); err != nil {
			h.t.Fatal(err)
		}
	}
}

// keysAgree: each project's file has what the memory has, and there is none besides.
func keysAgree(t *testing.T, s *Store) {
	t.Helper()
	s.keysTurn.Lock()
	defer s.keysTurn.Unlock()
	files, err := os.ReadDir(filepath.Join(s.dir, "keys"))
	if err != nil {
		t.Fatal(err)
	}
	there := map[string][]Grant{}
	for _, f := range files {
		var list []Grant
		if err := readJSON(filepath.Join(s.dir, "keys", f.Name()), &list); err != nil {
			t.Fatalf("%s: %v", f.Name(), err)
		}
		there[strings.TrimSuffix(f.Name(), ".json")] = list
	}
	if !reflect.DeepEqual(there, s.grants) {
		t.Fatalf("on the disk: %v\nin memory: %v", there, s.grants)
	}
}

// given is who gave which key to whom in a project, in order.
func given(t *testing.T, s *Store, project string) string {
	t.Helper()
	list, err := s.Grants(project, func(Grant) bool { return true })
	if err != nil {
		t.Fatal(err)
	}
	out := []string{}
	for _, g := range list {
		out = append(out, g.From+">"+g.To+":"+g.Key)
	}
	return strings.Join(out, " ")
}

// A phone gave as many keys as it may and gives them again and again, on a disk that writes one file after the other,
// 150 MB a second. The others' work goes on, and the phone is out at once.
func TestTheMostKeysHoldNobodyUp(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	h.project(owner, "p")
	h.project(owner, "q")
	h.theMost(phone)
	var one sync.Mutex
	var written, times atomic.Int64
	disk(t, func(file string) {
		n := int64(4 << 10) // of a file that only grows
		if info, err := os.Stat(file); err == nil && strings.HasSuffix(file, ".tmp") {
			n = info.Size()
		}
		if aKey(file) {
			written.Add(n)
			times.Add(1)
		}
		one.Lock()
		defer one.Unlock()
		time.Sleep(time.Millisecond + time.Duration(n)*time.Second/(150<<20))
	})
	news := node.stream("")
	news.next(t, "hello")
	lease := map[string]any{"ttlMs": 60000}
	h.call("POST", "/v1/projects/p/leases/lead", node.token, lease)

	stop := make(chan struct{})
	var all sync.WaitGroup
	for w := 0; w < 40; w++ {
		body := keyTo(phone, fmt.Sprint("its-", w), "k0", phone)
		all.Go(func() {
			for {
				select {
				case <-stop:
					return
				default:
				}
				if <-phone.answers("POST", fmt.Sprintf("/v1/projects/its-%d/keys", w), body) != 200 {
					return
				}
			}
		})
	}
	t.Cleanup(all.Wait)
	stopped := sync.OnceFunc(func() { close(stop) })
	t.Cleanup(stopped)
	h.until("the phone is busy", func() bool { return times.Load() > 5 })

	const soon = time.Second
	soonDone := func(what string, do func() int) {
		t.Helper()
		began := time.Now()
		status := do()
		if took := time.Since(began); status != 200 || took > soon {
			t.Errorf("%s: %d after %s", what, status, took)
		} else {
			t.Logf("%s: %s", what, took)
		}
	}
	post := func(d *device, method, path string, body any) func() int {
		return func() int { return within(t, path, 10*time.Second, d.answers(method, path, body)) }
	}
	for i := 0; i < 3; i++ {
		soonDone("an event", post(node, "POST", "/v1/projects/p/events", batch(node, "p", fmt.Sprint("e", i, "-"), 1)))
		soonDone("renewing a lease", post(node, "POST", "/v1/projects/p/leases/lead", lease))
	}
	soonDone("a document", post(node, "PUT", "/v1/projects/p/docs/board", map[string]any{"base": 0, "body": node.sealed("p", "doc:board", "eA")}))
	soonDone("a first lease", post(node, "POST", "/v1/projects/q/leases/lead", lease))
	soonDone("reading keys", post(node, "GET", "/v1/projects/p/keys", nil))
	if n, each := times.Load(), int64(maxGrantsOf/100*(maxGrantBytes+1000)); written.Load() > n*each {
		t.Errorf("%d KB written for %d keys", written.Load()>>10, n)
	}

	revocation := map[string]any{"envelope": owner.sign(envelope.TypeRevoke, "*", map[string]any{"kid": phone.kid}, time.Minute)}
	began := time.Now()
	answer := owner.answers("POST", "/v1/devices/revoke", revocation)
	news.next(t, "device")
	told := time.Since(began)
	status := within(t, "taking the phone out", 10*time.Second, answer)
	if took := time.Since(began); status != 200 || took > soon {
		t.Errorf("taking the phone out: %d after %s, the other computer heard of it after %s", status, took, told)
	} else {
		t.Logf("taking the phone out: %s, the other computer heard of it after %s", took, told)
	}
	stopped()
	h.until("its keys are gone", func() bool { return given(t, h.srv.store, "its-0")+given(t, h.srv.store, "its-99") == "" })
	h.srv.later.Wait()
	keysAgree(t, h.srv.store)
}

// The disk stands still while keys are written, for as long as it likes: only keys wait for it.
func TestOnlyKeysWaitForKeys(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	for _, id := range []string{"p", "q", "r"} {
		h.project(owner, id)
		for _, to := range []*device{phone, node} {
			if status, out := h.call("POST", "/v1/projects/"+id+"/keys", owner.token, keyTo(owner, id, "k", to)); status != 200 {
				t.Fatalf("key: %d %v", status, out)
			}
		}
	}
	news := node.stream("")
	news.next(t, "hello")
	writing, goOn := make(chan struct{}, 100), make(chan struct{})
	release := sync.OnceFunc(func() { close(goOn) })
	disk(t, func(file string) {
		if aKey(file) {
			writing <- struct{}{}
			<-goOn
		}
	})
	t.Cleanup(release)
	first := phone.answers("POST", "/v1/projects/p/keys", keyTo(phone, "p", "first", owner))
	<-writing
	second := phone.answers("POST", "/v1/projects/q/keys", keyTo(phone, "q", "second", owner))

	lease := map[string]any{"ttlMs": 60000}
	for _, c := range []struct {
		method, path string
		body         any
	}{
		{"POST", "/v1/projects/p/events", batch(node, "p", "e", 3)},
		{"PUT", "/v1/projects/p/docs/board", map[string]any{"base": 0, "body": node.sealed("p", "doc:board", "eA")}},
		{"POST", "/v1/projects/p/leases/lead", lease},
		{"POST", "/v1/projects/p/leases/lead", lease},
		{"GET", "/v1/projects/p/keys", nil},
		{"GET", "/v1/projects", nil},
	} {
		if status := within(t, c.method+" "+c.path, 5*time.Second, node.answers(c.method, c.path, c.body)); status != 200 {
			t.Fatalf("%s %s: %d", c.method, c.path, status)
		}
	}
	revocation := map[string]any{"envelope": owner.sign(envelope.TypeRevoke, "*", map[string]any{"kid": phone.kid}, time.Minute)}
	if status := within(t, "taking it out", 5*time.Second, owner.answers("POST", "/v1/devices/revoke", revocation)); status != 200 {
		t.Fatalf("revoke: %d", status)
	}
	if e := news.next(t, "device"); e["kid"] != phone.kid || e["state"] != Revoked {
		t.Fatalf("news: %v", e)
	}

	// The hub is killed here: what is on the disk now is all that the next one has.
	left := filepath.Join(t.TempDir(), "left")
	if err := os.CopyFS(left, os.DirFS(h.dir)); err != nil {
		t.Fatal(err)
	}
	release()
	within(t, "the first key", 10*time.Second, first)
	if status := within(t, "the second key", 10*time.Second, second); status == 200 {
		t.Error("a key of a device that is out was saved")
	}
	h.srv.later.Wait()
	want := func(what string, s *Store) {
		t.Helper()
		for _, id := range []string{"p", "q", "r"} {
			// The one write that was on its way may be there.
			if got := strings.TrimSuffix(given(t, s, id), " "+phone.kid+">"+owner.kid+":first"); got != owner.kid+">"+node.kid+":k" {
				t.Errorf("%s, %s: %s", what, id, got)
			}
		}
		if d, _ := s.Device(phone.kid); d.State != Revoked {
			t.Errorf("%s: the phone is %s", what, d.State)
		}
		keysAgree(t, s)
	}
	want("in the end", h.srv.store)
	if _, err := os.Stat(filepath.Join(left, "keys", "p.json.tmp")); err != nil {
		t.Fatalf("nothing was on its way: %v", err)
	}
	if err := os.Remove(filepath.Join(left, "keys", "p.json.tmp")); err != nil { // keysAgree wants none; the hub does not mind
		t.Fatal(err)
	}
	s, err := OpenStore(left)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	want("after the crash", s)
}

// A hub that stops does what it has still to do for a device that is out.
func TestAHubThatStopsDropsTheKeysFirst(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	phone := h.phone(owner)
	h.project(owner, "p")
	for _, to := range []*device{phone, owner} {
		if status, out := h.call("POST", "/v1/projects/p/keys", owner.token, keyTo(owner, "p", "k", to)); status != 200 {
			t.Fatalf("key: %d %v", status, out)
		}
	}
	goOn := make(chan struct{})
	release := sync.OnceFunc(func() { close(goOn) })
	disk(t, func(file string) {
		if aKey(file) {
			<-goOn
		}
	})
	t.Cleanup(release)
	if status, out := owner.revoke(phone.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	stopped := make(chan struct{})
	go func() {
		h.srv.Close()
		close(stopped)
	}()
	select {
	case <-stopped:
		t.Fatal("it stopped in the middle of a write")
	case <-time.After(100 * time.Millisecond):
	}
	release()
	<-stopped
	keysAgree(t, h.srv.store)
	if got := given(t, h.srv.store, "p"); got != owner.kid+">"+owner.kid+":k" {
		t.Fatalf("left: %s", got)
	}
}

// Taking a device out writes each file that had a key for it once, and no other.
func TestDroppingKeysWritesEachFileOnce(t *testing.T) {
	dir := t.TempDir()
	s := storeWith(t, dir, defaultQuota)
	for _, g := range []struct{ project, to string }{{"both", "a"}, {"both", "b"}, {"only", "b"}, {"none", "a"}} {
		if !s.HasProject(g.project) {
			project(t, s, g.project, "a")
		}
		for k := 0; k < 3; k++ {
			if err := s.PutGrants(g.project, []Grant{{From: "a", To: g.to, Key: fmt.Sprint("k", k)}}); err != nil {
				t.Fatal(err)
			}
		}
	}
	files := []string{}
	disk(t, func(file string) { files = append(files, filepath.Base(file)) })
	if err := s.DropGrantsTo("b"); err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(files) != "[both.json.tmp]" {
		t.Fatalf("written: %v", files)
	}
	if a, b := given(t, s, "both"), given(t, s, "only"); a != "a>a:k0 a>a:k1 a>a:k2" || b != "" {
		t.Fatalf("both: %s, only: %s", a, b)
	}
	keysAgree(t, s)
}

// A write that fails or stops in the middle changes nothing, and the next one is whole.
func TestAKeyIsSavedWholeOrNotAtAll(t *testing.T) {
	dir := t.TempDir()
	s := storeWith(t, dir, defaultQuota)
	project(t, s, "p", "a")
	put := func(key string) error { return s.PutGrants("p", []Grant{{From: "a", To: "b", Key: key}}) }
	if err := put("one"); err != nil {
		t.Fatal(err)
	}
	full, before := errors.New("no space left"), syncFile
	syncFile = func(*os.File) error { return full }
	defer func() { syncFile = before }()
	if err := put("two"); !errors.Is(err, full) {
		t.Fatalf("on a full disk: %v", err)
	}
	if got := given(t, s, "p"); got != "a>b:one" {
		t.Fatalf("in memory: %s", got)
	}
	keysAgree(t, s)
	// Those of a device that is out are out all the same, also after a start.
	if _, err := s.Revoke("b", "a", envelope.Envelope{}, 1); !errors.Is(err, full) {
		t.Fatalf("the list of devices: %v", err)
	}
	syncFile = before
	if _, err := s.Revoke("b", "a", envelope.Envelope{}, 1); err != nil {
		t.Fatal(err)
	}
	if err := s.PutGrants("p", []Grant{{From: "a", To: "a", Key: "own"}}); err != nil {
		t.Fatal(err)
	}
	syncFile = func(*os.File) error { return full }
	if err := s.DropGrantsTo("b"); !errors.Is(err, full) {
		t.Fatalf("dropping: %v", err)
	}
	syncFile = before
	if got := given(t, s, "p"); got != "a>a:own" {
		t.Fatalf("in memory: %s", got)
	}
	// What a crash left of a write is in the way of nobody.
	if err := os.WriteFile(s.grantsPath("p")+".tmp", []byte(`[{"from":"a","to`), 0o600); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err := OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if d, _ := s.Device("b"); d.State != Revoked || given(t, s, "p") != "a>a:own" {
		t.Fatalf("after a start: %s, %s", d.State, given(t, s, "p"))
	}
	if err := s.PutGrants("p", []Grant{{From: "a", To: "a", Key: "next"}}); err != nil {
		t.Fatal(err)
	}
	keysAgree(t, s)
}

// The keys that an older hub kept in one file are all there, each project's in its own.
func TestKeysOfAnOlderHub(t *testing.T) {
	dir := t.TempDir()
	s := storeWith(t, dir, defaultQuota)
	for _, id := range []string{"p", "q", "r"} {
		project(t, s, id, "a")
	}
	if err := s.PutDevice(Device{Kid: "out", Kind: "app", State: Revoked}); err != nil {
		t.Fatal(err)
	}
	record := envelope.Envelope{V: 1, Alg: "ES256", Kid: "a", Payload: "cGF5bG9hZA", Sig: "c2ln"}
	// As the older hub wrote it: r has none, "gone" is no project any more.
	older := map[string][]Grant{
		"p":    {{From: "a", To: "b", Key: "one", At: 5, Record: record}, {From: "b", To: "out", Key: "x"}, {From: "b", To: "a", Key: "two", At: 6}},
		"q":    {{From: "a", To: "out", Key: "x"}},
		"gone": {{From: "a", To: "b", Key: "x"}},
	}
	put := func() {
		t.Helper()
		if err := writeJSON(filepath.Join(dir, "keys.json"), older); err != nil {
			t.Fatal(err)
		}
	}
	open := func() {
		t.Helper()
		s.Close()
		next, err := OpenStore(dir)
		if err != nil {
			t.Fatal(err)
		}
		s = next
	}
	want := func(p, q, r string) {
		t.Helper()
		if a, b, c := given(t, s, "p"), given(t, s, "q"), given(t, s, "r"); a != p || b != q || c != r {
			t.Fatalf("p: %s, q: %s, r: %s", a, b, c)
		}
		if _, err := os.Stat(filepath.Join(dir, "keys.json")); !os.IsNotExist(err) {
			t.Fatalf("the old file: %v", err)
		}
		keysAgree(t, s)
	}
	put()
	open()
	want("a>b:one b>a:two", "", "")
	if g := s.grants["p"][0]; g.At != 5 || !reflect.DeepEqual(g.Record, record) {
		t.Fatalf("changed on the way: %+v", g)
	}
	open()
	want("a>b:one b>a:two", "", "")

	// Cut short before the old file was gone: once more, with the same end.
	put()
	open()
	want("a>b:one b>a:two", "", "")

	// An older hub ran here once more, and gave others since: what it says counts for its projects.
	if err := s.PutGrants("r", []Grant{{From: "a", To: "b", Key: "kept"}}); err != nil {
		t.Fatal(err)
	}
	older = map[string][]Grant{"p": {{From: "a", To: "b", Key: "three"}}}
	put()
	open()
	want("a>b:three", "", "a>b:kept")
	s.Close()

	// Damaged: the hub does not start, says where, and leaves everything as it is.
	for _, file := range []string{"keys.json", filepath.Join("keys", "p.json")} {
		path := filepath.Join(dir, file)
		before, _ := os.ReadFile(path)
		if err := os.WriteFile(path, []byte(`{"p": [`), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := OpenStore(dir); err == nil || !strings.Contains(err.Error(), filepath.ToSlash(file)) {
			t.Errorf("%s is damaged: %v", file, err)
		}
		if raw, err := os.ReadFile(path); err != nil || string(raw) != `{"p": [` {
			t.Errorf("%s: %s %v", file, raw, err)
		}
		if before == nil {
			_ = os.Remove(path)
		} else {
			_ = os.WriteFile(path, before, 0o600)
		}
	}
}

// Keys that are given while projects make room and devices are taken out: in the end the disk has what the memory
// has, and nothing of a project that is not there.
func TestKeysWhileProjectsComeAndGo(t *testing.T) {
	dir := t.TempDir()
	max := defaultQuota
	max.projects = 6
	s := storeWith(t, dir, max)
	for i := 0; i < 8; i++ {
		if err := s.PutDevice(Device{Kid: fmt.Sprint("d", i), Kind: "app", State: Active}); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 5; i++ {
		project(t, s, fmt.Sprint("old", i), fmt.Sprint("d", i))
	}
	project(t, s, "stays", "a")
	var all sync.WaitGroup
	for i := 0; i < 5; i++ {
		all.Go(func() { // its maker goes, then it may make room; a device that is in gives keys in it meanwhile
			kid := fmt.Sprint("d", i)
			if _, err := s.Revoke(kid, "a", envelope.Envelope{}, 1); err != nil {
				t.Error(err)
			}
			if err := s.DropGrantsTo(kid); err != nil {
				t.Error(err)
			}
		})
		all.Go(func() {
			for k := 0; k < 20; k++ {
				for _, id := range []string{fmt.Sprint("old", i), "stays"} {
					err := s.PutGrants(id, []Grant{{From: "a", To: fmt.Sprint("d", k%8), Key: fmt.Sprint(i, "-", k)}})
					if err != nil && !errors.Is(err, errNotFound) {
						t.Error(err)
					}
				}
			}
		})
		all.Go(func() {
			if _, _, err := s.PutProject(fmt.Sprint("new", i), "new", "b", 1); err != nil && !errors.Is(err, ErrFull) {
				t.Error(err)
			}
		})
	}
	all.Wait()
	for id, list := range s.grants {
		if !s.HasProject(id) {
			t.Errorf("%d keys of %s, which is not there", len(list), id)
		}
		for _, g := range list {
			if !s.active(g.To) {
				t.Errorf("a key for %s, which is out", g.To)
			}
		}
	}
	keysAgree(t, s)
	had := len(s.grants["stays"])
	s.Close()
	s, err := OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	keysAgree(t, s)
	if len(s.grants["stays"]) != had || had == 0 {
		t.Fatalf("%d keys, then %d", had, len(s.grants["stays"]))
	}
}
