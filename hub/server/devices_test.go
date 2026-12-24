package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// lets: this device's approval of another one, with a name and as much besides as the test likes.
func (d *device) lets(other *device, kind, name, more string) map[string]any {
	about := map[string]any{"kid": other.kid, "name": name, "kind": kind, "jwk": other.jwk, "strong": false}
	if more != "" {
		about["more"] = more
	}
	return map[string]any{"envelope": d.sign(envelope.TypeTrust, "*", map[string]any{"device": about}, time.Minute)}
}

func TestWhatStaysOfADeviceIsSmall(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	large := strings.Repeat("x", maxDeviceBytes)
	registers := func(d *device, name string, enc envelope.Envelope) int {
		status, _ := h.call("POST", "/v1/devices", "", map[string]any{"name": name, "kind": "app", "jwk": d.jwk, "enc": enc})
		return status
	}
	// As the apps cut a name: 80 characters, whatever each of them takes.
	longest := strings.Repeat("界", 80)
	phone := h.newDevice()
	enc := h.newDevice()
	if status := registers(phone, longest+"界", phone.encRecord()); status != 400 {
		t.Fatalf("a longer name: %d", status)
	}
	if status := registers(phone, longest, phone.record(envelope.RecordEnc, map[string]any{"enc": enc.jwk, "more": large})); status != 400 {
		t.Fatalf("a large encryption key: %d", status)
	}
	if status := registers(phone, longest, phone.encRecord()); status != 202 {
		t.Fatalf("the longest name: %d", status)
	}
	approve := func(name, more string) (int, map[string]any) {
		return h.call("POST", "/v1/devices/approve", owner.token, owner.lets(phone, "app", name, more))
	}
	for what, status := range map[string]int{
		"a longer name in an approval": first(approve(longest+"界", "")),
		"a large approval":             first(approve("Pocket", large)),
	} {
		if status != 400 || h.state(phone.kid) != Pending {
			t.Fatalf("%s: %d, %s", what, status, h.state(phone.kid))
		}
	}
	if status, out := approve(longest, ""); status != 200 {
		t.Fatalf("approved with the longest name: %d %v", status, out)
	}
	d, _ := h.srv.store.Device(phone.kid)
	if d.Name != longest || len(d.Approval.Payload) > maxDeviceBytes/2 || len(d.Enc.Payload) > maxDeviceBytes/2 {
		t.Fatalf("%q, an approval of %d, a key of %d", d.Name, len(d.Approval.Payload), len(d.Enc.Payload))
	}
	revoke := func(more string) int {
		status, _ := h.call("POST", "/v1/devices/revoke", node.token, map[string]any{"envelope": node.sign(envelope.TypeRevoke, "*", map[string]any{"kid": phone.kid, "more": more}, time.Minute)})
		return status
	}
	if status := revoke(large); status != 400 || h.state(phone.kid) != Active {
		t.Fatalf("a large revocation: %d, %s", status, h.state(phone.kid))
	}
	if status := revoke(""); status != 200 || h.state(phone.kid) != Revoked {
		t.Fatalf("a revocation: %d, %s", status, h.state(phone.kid))
	}
}

func first(status int, _ map[string]any) int { return status }

// The list of a hub from before: whole when it is opened, and without what nobody needs once it is written again.
func TestRowsOfDevicesThatAreOutShrink(t *testing.T) {
	dir := t.TempDir()
	env := func(by string, size int) *envelope.Envelope {
		return &envelope.Envelope{V: 1, Alg: "ES256", Kid: by, Payload: strings.Repeat("A", size)}
	}
	row := func(kid, by, state string, revokedBy string) *Device {
		d := &Device{Kid: kid, Name: kid, Kind: "node", State: state, ApprovedBy: by, CreatedAt: 1, ApprovedAt: 2, Enc: env(kid, 60_000), Approval: env(by, 60_000)}
		if state == Revoked {
			d.RevokedAt = 3
		}
		if revokedBy != "" {
			d.Revocation = env(revokedBy, 300)
		}
		return d
	}
	owner := row("owner", "setup-code", Active, "")
	owner.Approval = nil
	old := map[string]*Device{
		"owner": owner,
		// It let one in that is still there, and was itself let in by one that is out.
		"first":  row("first", "owner", Revoked, "owner"),
		"second": row("second", "first", Revoked, "owner"),
		"third":  row("third", "second", Active, ""),
		// It took another one out.
		"judge": row("judge", "owner", Revoked, "owner"),
		"taken": row("taken", "owner", Revoked, "judge"),
		// It only went along.
		"along": row("along", "judge", Revoked, ""),
	}
	file := filepath.Join(dir, "devices.json")
	if err := writeJSON(file, old); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(file)
	s, err := OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if now, _ := os.ReadFile(file); !bytes.Equal(now, before) {
		t.Fatal("opening writes the list")
	}
	check := func(when string, s *Store) {
		t.Helper()
		for kid, want := range map[string]struct{ enc, approval bool }{
			"owner": {true, false}, "third": {true, true},
			"first": {false, true}, "second": {false, true}, "judge": {false, true},
			"taken": {false, false}, "along": {false, false},
		} {
			d, ok := s.Device(kid)
			if !ok || (d.Enc != nil) != want.enc || (d.Approval != nil) != want.approval {
				t.Errorf("%s: %s: key %v, approval %v", when, kid, d.Enc != nil, d.Approval != nil)
			}
			o := old[kid]
			if d.Name != kid || d.State != o.State || d.ApprovedBy != o.ApprovedBy || d.RevokedAt != o.RevokedAt || (d.Revocation == nil) != (o.Revocation == nil) {
				t.Errorf("%s: %s is another one: %+v", when, kid, d)
			}
		}
	}
	check("opened", s)
	if err := s.PutDevice(Device{Kid: "new", State: Pending, PairUntil: 9}); err != nil {
		t.Fatal(err)
	}
	if n := size(t, file); n > int64(len(before))*3/4 {
		t.Fatalf("%d bytes of %d", n, len(before))
	}
	again, err := OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	check("opened again", again)
	// Once the last one that stands on them is out, they shrink too, and so does that one.
	if _, err := s.Revoke("third", "owner", envelope.Envelope{Kid: "owner"}, 4); err != nil {
		t.Fatal(err)
	}
	for _, kid := range []string{"first", "second", "third"} {
		if d, _ := s.Device(kid); d.Enc != nil || d.Approval != nil || d.Revocation == nil {
			t.Errorf("%s: %+v", kid, d)
		}
	}
}

// hearer is a computer's own list, by the rules of TrustStore (packages/server/src/cloud/trust.ts): who is in it, and
// who let each of them in.
type hearer map[string]string

func (l hearer) hears(rows []Device) {
	said := []*envelope.Envelope{}
	for _, d := range rows {
		for _, e := range []*envelope.Envelope{d.Approval, d.Revocation} {
			if e != nil {
				said = append(said, e)
			}
		}
	}
	gone := map[string]bool{}
	of := func(e *envelope.Envelope) (lets, takes string) {
		what, kid, _ := strings.Cut(e.Payload, " ")
		if what == "lets" {
			return kid, ""
		}
		return "", kid
	}
	for more := true; more; {
		more = false
		for _, e := range said {
			if kid, _ := of(e); kid != "" && l[e.Kid] != "" && l[kid] == "" {
				l[kid] = e.Kid
				more = true
			}
		}
	}
	then := hearer{}
	for kid, by := range l {
		then[kid] = by
	}
	for _, e := range said {
		_, kid := of(e)
		if kid == "" || then[e.Kid] == "" {
			continue
		}
		gone[kid] = true
		for more := true; more; {
			more = false
			for k, by := range l {
				if !gone[k] && gone[by] {
					gone[k] = true
					more = true
				}
			}
		}
		for k := range gone {
			delete(l, k)
		}
	}
}

// A computer that was off meanwhile, or is new, ends with the same devices whether it reads the whole list or what the
// hub leaves of it. Only one that is out here and was taken out by somebody that computer does not know may be missing:
// it is not let in there at all then.
func TestAComputerThatWasOffTrustsTheSame(t *testing.T) {
	before := syncFile // thousands of small changes: nothing here is about the disk
	syncFile = func(*os.File) error { return nil }
	t.Cleanup(func() { syncFile = before })
	same, missing := 0, 0
	for seed := int64(0); seed < 200; seed++ {
		random := rand.New(rand.NewSource(seed))
		s := storeWith(t, t.TempDir(), defaultQuota)
		full := map[string]Device{}
		keep := func() {
			for _, d := range s.Devices() {
				was := full[d.Kid]
				if d.Approval == nil {
					d.Approval = was.Approval
				}
				full[d.Kid] = d
			}
		}
		lists := func() (whole, left []Device) {
			for _, d := range s.Devices() {
				whole, left = append(whole, full[d.Kid]), append(left, d)
			}
			return
		}
		// Computers that typed the code of one of the first two, and looked at the list now and then.
		off := []hearer{{"a": "typed"}, {"b": "typed"}, {"a": "typed", "b": "typed"}}
		for i, step := 0, 0; step < 25; step++ {
			in := []string{}
			for _, d := range s.Devices() {
				if d.State == Active {
					in = append(in, d.Kid)
				}
			}
			sort.Strings(in)
			by := in[random.Intn(len(in))]
			if random.Intn(3) > 0 {
				i++
				kid := fmt.Sprint("d", i)
				if err := s.PutDevice(Device{Kid: kid, Kind: "node", State: Pending, Enc: &envelope.Envelope{Kid: kid}, CreatedAt: int64(step)}); err != nil {
					t.Fatal(err)
				}
				if _, err := s.UpdateDevice(kid, by, func(d *Device) error {
					d.State, d.ApprovedBy, d.Approval = Active, by, &envelope.Envelope{Kid: by, Payload: "lets " + kid}
					return nil
				}); err != nil {
					t.Fatal(err)
				}
			} else if kid := in[random.Intn(len(in))]; len(in) > 1 {
				_, _ = s.Revoke(kid, by, envelope.Envelope{Kid: by, Payload: "takes " + kid}, int64(step))
			}
			keep()
			if random.Intn(6) == 0 {
				whole, _ := lists()
				some := hearer{}
				for kid, by := range off[random.Intn(len(off))] {
					some[kid] = by
				}
				some.hears(whole)
				if len(some) > 0 {
					off = append(off, some)
				}
			}
		}
		whole, left := lists()
		for n, l := range off {
			a, b := hearer{}, hearer{}
			for kid, by := range l {
				a[kid], b[kid] = by, by
			}
			a.hears(whole)
			b.hears(left)
			for kid := range b {
				if a[kid] == "" {
					t.Fatalf("seed %d: computer %d with %v trusts %s only by what is left", seed, n, l, kid)
				}
			}
			for kid := range a {
				if b[kid] != "" {
					same++
				} else if missing++; full[kid].State != Revoked {
					t.Fatalf("seed %d: computer %d with %v no longer trusts %s, which is %s", seed, n, l, kid, full[kid].State)
				}
			}
		}
	}
	if same < 1000 {
		t.Fatalf("only %d devices compared, %d missing", same, missing)
	}
}

func TestTheListOfDevicesHasAnEnd(t *testing.T) {
	max := defaultQuota
	max.devices = 6
	s := storeWith(t, t.TempDir(), max)
	joins := func(kid, by string) error {
		if err := s.PutDevice(Device{Kid: kid, Kind: "node", State: Pending, PairUntil: 1 << 60}); err != nil {
			t.Fatal(err)
		}
		_, err := s.UpdateDevice(kid, by, func(d *Device) error {
			d.State, d.ApprovedBy, d.Approval = Active, by, &envelope.Envelope{Kid: by}
			return nil
		})
		return err
	}
	out := func(kid, by string, at int64) {
		t.Helper()
		if _, err := s.Revoke(kid, by, envelope.Envelope{Kid: by}, at); err != nil {
			t.Fatal(err)
		}
	}
	has := func(want string) {
		t.Helper()
		got := []string{}
		for _, d := range s.Devices() {
			got = append(got, d.Kid+":"+d.State[:1])
		}
		sort.Strings(got)
		if strings.Join(got, " ") != want {
			t.Fatalf("%v, not %s", got, want)
		}
	}
	for _, step := range [][2]string{{"c", "a"}, {"d", "c"}, {"e", "c"}, {"f", "d"}} {
		if err := joins(step[0], step[1]); err != nil {
			t.Fatal(err)
		}
	}
	// All of them are in: nobody makes room. The newcomer goes on waiting, and so do others.
	if err := joins("g", "a"); !errors.Is(err, ErrFull) {
		t.Fatalf("one more: %v", err)
	}
	has("a:a b:a c:a d:a e:a f:a g:p")
	// c goes, and e with it; d stays, as it signed that, and f with d.
	out("c", "d", 10)
	has("a:a b:a c:r d:a e:r f:a g:p")
	// The one that went along goes first. c stays as long as somebody who is in stands on it.
	if err := joins("g", "a"); err != nil {
		t.Fatal(err)
	}
	has("a:a b:a c:r d:a f:a g:a")
	if err := joins("h", "a"); !errors.Is(err, ErrFull) {
		t.Fatalf("one that is needed made room: %v", err)
	}
	out("f", "a", 20)
	if err := joins("h", "a"); err != nil {
		t.Fatal(err)
	}
	has("a:a b:a c:r d:a g:a h:a")
	out("d", "a", 30)
	for i, kid := range []string{"i", "j"} {
		if err := joins(kid, "a"); err != nil {
			t.Fatal(err)
		}
		has([]string{"a:a b:a d:r g:a h:a i:a", "a:a b:a g:a h:a i:a j:a"}[i])
	}
	// Of two that went together, the one that only went along, whatever their ids.
	out("i", "a", 40)
	if err := joins("k", "j"); err != nil {
		t.Fatal(err)
	}
	out("j", "a", 50)
	if err := joins("l", "a"); err != nil {
		t.Fatal(err)
	}
	has("a:a b:a g:a h:a j:r l:a")
	// Those that wait take nobody's place.
	for i := 0; i < 5; i++ {
		if err := s.PutDevice(Device{Kid: fmt.Sprint("w", i), State: Pending}); err != nil {
			t.Fatal(err)
		}
	}
	if len(s.Devices()) != 11 {
		t.Fatalf("%d devices", len(s.Devices()))
	}
}

func TestAFullListOfDevicesIsSaid(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	h.srv.store.max.devices = 2
	owner, _ := pair(t, h)
	phone := h.newDevice()
	phone.register("app", "")
	if status, out := owner.approve(phone, "app"); status != 507 || h.state(phone.kid) != Pending {
		t.Fatalf("%d %v, %s", status, out, h.state(phone.kid))
	}
}

func TestCommandsGoWithTheirDevice(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone, child := h.joins(owner, "app"), h.joins(node, "app")
	send := func(from, to *device) string {
		t.Helper()
		status, out := h.call("POST", "/v1/commands", from.token, map[string]any{"envelope": from.sign(envelope.TypeCmd, to.kid, from.box(), time.Minute)})
		if status != 202 {
			t.Fatalf("command: %d %v", status, out)
		}
		return out["jti"].(string)
	}
	answer := func(d *device, jti string) int {
		status, _ := h.call("POST", "/v1/commands/"+jti+"/result", d.token, d.result(jti))
		return status
	}
	is := func(d *device, jti string) any {
		_, out := h.call("GET", "/v1/commands/"+jti, d.token, nil)
		return out["state"]
	}
	done := send(phone, node)
	if status := answer(node, done); status != 200 {
		t.Fatalf("answer: %d", status)
	}
	fromNode, fromChild, toNode, stays := send(node, owner), send(child, owner), send(phone, node), send(phone, owner)
	if status, out := owner.revoke(node.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	// What it sent, and what the one it had let in sent, goes to nobody any more; what waits for it waits for nobody.
	commands := owner.stream("")
	commands.next(t, "hello")
	raw, _ := json.Marshal(commands.next(t, "command")["envelope"])
	var env envelope.Envelope
	_ = json.Unmarshal(raw, &env)
	if p, err := env.Peek(); err != nil || p.Jti != stays {
		t.Fatalf("the first command is %v (%v), not the phone's", p, err)
	}
	for what, got := range map[string]any{"of the one taken out": is(owner, fromNode), "of the one it let in": is(owner, fromChild), "for the one taken out": is(phone, toNode)} {
		if got != nil {
			t.Errorf("a command %s is still there: %v", what, got)
		}
	}
	if status := answer(owner, fromNode); status != 404 {
		t.Errorf("an answer to it: %d", status)
	}
	// What was answered before is still told to the one that asked, and nobody else's command is touched.
	if is(phone, done) != "done" || is(phone, stays) != "delivered" {
		t.Errorf("%v, %v", is(phone, done), is(phone, stays))
	}
	if status, _ := h.call("POST", "/v1/commands", phone.token, map[string]any{"envelope": phone.sign(envelope.TypeCmd, node.kid, phone.box(), time.Minute)}); status != 404 {
		t.Errorf("a new command for it: %d", status)
	}
	// Nor is the room of whoever sent them taken.
	if status, out := owner.revoke(phone.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	h.srv.mu.Lock()
	defer h.srv.mu.Unlock()
	if len(h.srv.commands) != 0 {
		t.Errorf("%d commands are left", len(h.srv.commands))
	}
}

// At whichever moment of a command the device it is for is taken out: nothing waits for that device afterwards.
func TestNoCommandWaitsForADeviceThatGoesMeanwhile(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	var left atomic.Int64
	var meanwhile atomic.Pointer[func()]
	real := h.srv.now
	h.srv.now = func() time.Time {
		if do := meanwhile.Load(); do != nil && left.Add(-1) == 0 {
			meanwhile.Store(nil)
			(*do)()
		}
		return real()
	}
	owner, _ := pair(t, h)
	phone := h.joins(owner, "app")
	// The hub looks at its clock for the session, for the limit, for the signature and for the queue. The first is under
	// a lock that a removal waits for as well.
	for look := int64(2); look <= 4; look++ {
		target := h.joins(owner, "node")
		env, status := phone.sign(envelope.TypeCmd, target.kid, phone.box(), time.Minute), 0
		do := func() { status, _ = owner.revoke(target.kid) }
		left.Store(look)
		meanwhile.Store(&do)
		sent, out := h.call("POST", "/v1/commands", phone.token, map[string]any{"envelope": env})
		if status != 200 || sent != 404 {
			t.Fatalf("at look %d: taken out %d, sent %d %v", look, status, sent, out)
		}
		h.srv.mu.Lock()
		if n := len(h.srv.commands); n != 0 {
			t.Errorf("at look %d: %d commands wait", look, n)
		}
		h.srv.mu.Unlock()
	}
}

// A project that made room and is made again begins anew, also on a stream that was open all the time.
func TestAProjectMadeAgainIsHeardOnOpenStreams(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	h.srv.store.max.projects = 2
	owner, node := pair(t, h)
	h.project(owner, "stays")
	h.project(node, "p")
	node.post("p", 0, 5, 100)
	open, behind := owner.stream(""), owner.stream("?projects=p&after=p:2")
	open.next(t, "hello")
	hears := func(s *sse, seqs ...float64) {
		t.Helper()
		for _, want := range seqs {
			if e := s.next(t, "event"); e["project"] != "p" || e["seq"] != want {
				t.Fatalf("event %v of %v, not %v", e["seq"], e["project"], want)
			}
		}
	}
	hears(behind, 3, 4, 5)
	node.post("p", 5, 1, 100)
	hears(open, 6)
	hears(behind, 6)
	if status, out := owner.revoke(node.kid); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	// Its place is taken by another one, and it comes back with more or fewer events than it had.
	h.project(owner, "q")
	if h.srv.store.HasProject("p") {
		t.Fatal("it did not make room")
	}
	h.srv.store.max.projects = 3
	h.project(owner, "p")
	owner.post("p", 0, 2, 100)
	hears(open, 1, 2)
	hears(behind, 1, 2)
	owner.post("p", 2, 8, 100)
	hears(open, 3, 4, 5, 6, 7, 8, 9, 10)
	hears(behind, 3, 4, 5, 6, 7, 8, 9, 10)
	// With a cursor from before, a new stream still begins with what comes.
	ahead := owner.stream("?projects=p&after=p:900")
	ahead.next(t, "hello")
	owner.post("p", 10, 1, 100)
	hears(ahead, 11)
}

// More came than the stream had been sent of the old one before it looked: none is left out.
func TestAProjectMadeAgainLeavesNoGap(t *testing.T) {
	s := storeWith(t, t.TempDir(), defaultQuota)
	s.max.projects = 1
	project(t, s, "p", "a")
	for i := 0; i < 3; i++ {
		add(t, s, "p", "a", fmt.Sprint(i), 10)
	}
	at := s.LastEvents()["p"]
	if _, err := s.Revoke("a", "b", envelope.Envelope{}, 1); err != nil {
		t.Fatal(err)
	}
	project(t, s, "q", "b")
	s.max.projects = 2
	project(t, s, "p", "b")
	for i := 0; i < 5; i++ {
		add(t, s, "p", "b", fmt.Sprint(i), 10)
	}
	recs, now, err := s.eventsFrom("p", at, 10, eventsPage)
	if err != nil || len(recs) != 5 || recs[0].Seq != 1 || now != s.LastEvents()["p"] {
		t.Fatalf("%d events, at %v: %v", len(recs), now, err)
	}
	if more, then, err := s.eventsFrom("p", now, 10, eventsPage); err != nil || len(more) != 0 || then != now {
		t.Fatalf("%d more, at %v: %v", len(more), then, err)
	}
}
