package server

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// A vault with phones, a kit and a service of its own. The boxes are closed for nobody: the hub cannot open them, nor can this.

type J = map[string]any

func vaultID() string { return hex.EncodeToString(randomBytes(16)) }
func randomBytes(n int) []byte {
	b, _ := base64.RawURLEncoding.DecodeString(envelope.RandomID())
	return b[:n]
}

// phoneIn is a phone with its keys: "strong" and "day" are devices of the hub.
type phoneIn struct {
	strong, day, release, open *device
	token                      string // of the everyday key's session
}

func (p *phoneIn) member() J {
	return J{"kid": p.strong.kid, "role": "phone", "jwk": p.strong.jwk, "day": p.day.jwk, "release": p.release.jwk, "open": J{"alg": "p256", "key": p.open.jwk}, "proof": "hardware"}
}

func plainMember(role string, sign, open *device) J {
	return J{"kid": sign.kid, "role": role, "jwk": sign.jwk, "open": J{"alg": "p256", "key": open.jwk}}
}

// addAs lets a device in at the hub, by the word of one that may.
func addAs(t *testing.T, by, d *device, kind string, strong bool) {
	t.Helper()
	if status, out := d.h.call("POST", "/v1/devices", "", J{"name": kind, "kind": kind, "jwk": d.jwk, "enc": d.encRecord(), "strong": strong}); status != 202 {
		t.Fatalf("register: %d %v", status, out)
	}
	env := by.sign(envelope.TypeTrust, "*", J{"device": J{"kid": d.kid, "name": kind, "kind": kind, "jwk": d.jwk, "strong": strong}}, time.Minute)
	if status, out := d.h.call("POST", "/v1/devices/approve", by.token, J{"envelope": env}); status != 200 {
		t.Fatalf("approve: %d %v", status, out)
	}
	d.login()
}

func newPhone(t *testing.T, owner *device) *phoneIn {
	t.Helper()
	h := owner.h
	p := &phoneIn{strong: h.newDevice(), day: h.newDevice(), release: h.newDevice(), open: h.newDevice()}
	addAs(t, owner, p.strong, "app", true)
	addAs(t, owner, p.day, "app", false)
	p.token = p.day.token
	return p
}

// book is what a phone knows of the vault: enough to write the next thing.
type book struct {
	t       *testing.T
	h       *hub
	id      string
	rosters []envelope.Envelope
	members []J
	gone    []J
	list    string
	sweep   string
	key     envelope.JWK
	n       map[string]int64  // of each phone
	prev    map[string]string // its last change
}

func grantsFor(h *hub, members []J, roles ...string) []J {
	out := []J{}
	for _, m := range members {
		if slices.Contains(roles, m["role"].(string)) {
			out = append(out, J{"to": m["kid"], "box": boxed(h)})
		}
	}
	return out
}

func boxed(h *hub) J { return J{"epk": h.newDevice().jwk, "n": "AAAAAAAAAAAAAAAA", "c": "Y2xvc2Vk"} }

// next makes the roster after the newest one. The keys are new when somebody leaves.
func (b *book) next(by *device, members []J, gone []J) envelope.Envelope {
	was := map[any]bool{}
	for _, m := range b.members {
		was[m["kid"]] = true
	}
	var added []J
	for _, m := range members {
		if !was[m["kid"]] {
			added = append(added, m)
		}
	}
	list, sweep, key, to := b.list, b.sweep, b.key, added
	if len(b.rosters) == 0 || len(gone) > len(b.gone) {
		list, sweep, key, to = vaultID(), vaultID(), b.h.newDevice().jwk, members
	}
	if gone == nil {
		gone = []J{}
	}
	body := J{"v": 1, "n": len(b.rosters) + 1, "members": members, "gone": gone,
		"list":  J{"id": list, "grants": grantsFor(b.h, to, "phone", "kit")},
		"sweep": J{"id": sweep, "key": key, "grants": grantsFor(b.h, to, "phone")}}
	if len(b.rosters) > 0 {
		body["vault"], body["prev"] = b.id, envelope.VaultHash(b.rosters[len(b.rosters)-1].Payload)
	}
	return by.record(envelope.RecordRoster, body)
}

// took notes that a roster counts now.
func (b *book) took(e envelope.Envelope) {
	raw, _ := base64.RawURLEncoding.DecodeString(e.Payload)
	var p struct {
		Body struct {
			Members, Gone []J
			List          struct{ ID string }
			Sweep         struct {
				ID  string
				Key envelope.JWK
			}
		}
	}
	_ = json.Unmarshal(raw, &p)
	if len(b.rosters) == 0 {
		b.id = "v_" + envelope.VaultHash(e.Payload)[:22]
	}
	b.rosters = append(b.rosters, e)
	b.members, b.gone, b.list, b.sweep, b.key = p.Body.Members, p.Body.Gone, p.Body.List.ID, p.Body.Sweep.ID, p.Body.Sweep.Key
}

func (b *book) roster(by *device, token string, members, gone []J) (int, J) {
	e := b.next(by, members, gone)
	path := "/v1/vaults/" + b.id + "/rosters"
	if b.id == "" {
		path = "/v1/vaults"
	}
	status, out := b.h.call("POST", path, token, J{"rosters": []envelope.Envelope{e}})
	if status < 300 {
		b.took(e)
	}
	return status, out
}

func newVault(t *testing.T, h *hub, p *phoneIn, more ...J) *book {
	t.Helper()
	b := &book{t: t, h: h, n: map[string]int64{}, prev: map[string]string{}}
	if status, out := b.roster(p.strong, p.token, append([]J{p.member()}, more...), nil); status != 201 || out["vault"] != b.id {
		t.Fatalf("a new vault: %d %v", status, out)
	}
	return b
}

func (b *book) let(by *phoneIn, m J) {
	b.t.Helper()
	if status, out := b.roster(by.strong, by.token, append(slices.Clone(b.members), m), b.gone); status != 200 {
		b.t.Fatalf("let in: %d %v", status, out)
	}
}

func (b *book) without(kid string) []J {
	return slices.DeleteFunc(slices.Clone(b.members), func(m J) bool { return m["kid"] == kid })
}

type closedText struct{ Ver, Text string }

// item makes the text of an item: "secret" stands in it as closed content, so that it can be looked for on the disk.
func (b *book) item(id, secret string, cards ...string) closedText {
	card := []J{}
	for _, to := range cards {
		card = append(card, J{"to": to, "by": b.members[0]["kid"], "box": boxed(b.h)})
	}
	raw, _ := json.Marshal(J{"v": 1, "item": id, "list": J{"key": b.list, "n": "AAAAAAAAAAAAAAAA", "c": base64.RawURLEncoding.EncodeToString([]byte(secret))}, "parts": []J{}, "card": card})
	t := base64.RawURLEncoding.EncodeToString(raw)
	return closedText{envelope.VaultHash(t), t}
}

// change signs the next change of a phone, by the newest roster.
func (b *book) change(p *phoneIn, items ...J) envelope.Envelope {
	kid := p.strong.kid
	body := J{"v": 1, "vault": b.id, "roster": envelope.VaultHash(b.rosters[len(b.rosters)-1].Payload), "n": b.n[kid] + 1, "seen": []J{}, "items": items}
	if b.n[kid] > 0 {
		body["prev"] = b.prev[kid]
	}
	return p.strong.record(envelope.RecordChange, body)
}

func (b *book) post(p *phoneIn, e envelope.Envelope, again bool, texts ...closedText) (int, J) {
	bodies := []J{}
	for _, t := range texts {
		bodies = append(bodies, J{"ver": t.Ver, "text": t.Text})
	}
	req := J{"record": e, "bodies": bodies}
	if again {
		req["again"] = true
	}
	return b.h.call("POST", "/v1/vaults/"+b.id+"/changes", p.token, req)
}

func (b *book) did(p *phoneIn, e envelope.Envelope) {
	b.n[p.strong.kid]++
	b.prev[p.strong.kid] = envelope.VaultHash(e.Payload)
}

// put writes one change, which has to be taken.
func (b *book) put(p *phoneIn, id string, over []string, t closedText) envelope.Envelope {
	b.t.Helper()
	if over == nil {
		over = []string{}
	}
	e := b.change(p, J{"item": id, "ver": t.Ver, "over": over})
	if status, out := b.post(p, e, false, t); status != 200 {
		b.t.Fatalf("a change: %d %v", status, out)
	}
	b.did(p, e)
	return e
}

func (b *book) read(token, ver string) int {
	status, _ := b.h.call("GET", "/v1/vaults/"+b.id+"/bodies/"+ver, token, nil)
	return status
}

// onDisk tells whether something stands in any file of the hub, as it is or as it was sent.
func onDisk(t *testing.T, dir, what string) bool {
	t.Helper()
	found := false
	forms := [][]byte{[]byte(what), []byte(base64.RawURLEncoding.EncodeToString([]byte(what)))}
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		raw, err := os.ReadFile(path)
		for _, f := range forms {
			found = found || bytes.Contains(raw, f) || strings.Contains(d.Name(), string(f))
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return found
}

func want(t *testing.T, what string, status int, out J, wanted int) {
	t.Helper()
	if status != wanted {
		t.Errorf("%s: %d %v, not %d", what, status, out, wanted)
	}
}

func TestAVaultFromTwoPhones(t *testing.T) {
	c := &clock{t: time.Now()}
	h := newHub(t, t.TempDir(), c)
	owner, _ := pair(t, h)
	a, b := newPhone(t, owner), newPhone(t, owner)
	kit := plainMember("kit", h.newDevice(), h.newDevice())
	v := newVault(t, h, a, kit)

	// Nobody but a member sees that there is a vault.
	if status, out := h.call("GET", "/v1/vaults", b.token, nil); status != 200 || len(out["vaults"].([]any)) != 0 {
		t.Fatalf("a stranger's vaults: %d %v", status, out)
	}
	if status, _ := h.call("GET", "/v1/vaults/"+v.id+"/rosters", b.token, nil); status != 404 {
		t.Fatalf("a stranger reads the roster: %d", status)
	}

	// The second phone says what its keys are; the first finds it, and lets it in.
	join := J{"v": 1, "role": "phone", "jwk": b.strong.jwk, "day": b.day.jwk, "release": b.release.jwk, "open": J{"alg": "p256", "key": b.open.jwk}}
	status, out := h.call("POST", "/v1/vaults/joins", b.token, J{"record": b.strong.record(envelope.RecordJoin, join)})
	want(t, "wants in", status, out, 200)
	status, out = h.call("GET", "/v1/vaults/joins", b.token, nil)
	want(t, "who is in no vault looks who wants in", status, out, 403)
	status, out = h.call("GET", "/v1/vaults/joins", a.token, nil)
	if status != 200 || len(out["records"].([]any)) != 1 || out["records"].([]any)[0].(J)["kid"] != b.strong.kid {
		t.Fatalf("who wants in: %d %v", status, out)
	}
	events := b.day.stream("")
	v.let(a, b.member())
	if e := events.next(t, "vault"); e["vault"] != v.id || e["roster"] != 2.0 || e["seq"] != 0.0 || e["to"] != nil {
		t.Fatalf("told: %v", e)
	}
	if _, out = h.call("GET", "/v1/vaults/joins", a.token, nil); len(out["records"].([]any)) != 0 {
		t.Fatalf("still waits: %v", out)
	}

	// One writes, the other changes it: what was replaced is gone from the disk when the answer is there.
	shop, first, second := vaultID(), v.item("", ""), v.item("", "")
	first, second = v.item(shop, "made-up closed text one"), v.item(shop, "made-up closed text two")
	record := v.put(a, shop, nil, first)
	if e := events.next(t, "vault"); e["seq"] != 1.0 {
		t.Fatalf("told: %v", e)
	}
	if !onDisk(t, h.dir, base64.RawURLEncoding.EncodeToString([]byte("made-up closed text one"))) && !onDisk(t, h.dir, first.Text) {
		t.Fatal("the first text is nowhere")
	}
	status, out = v.post(a, record, false, first)
	if status != 200 || out["seq"] != 1.0 {
		t.Fatalf("the same once more: %d %v", status, out)
	}
	v.put(b, shop, []string{first.Ver}, second)
	if onDisk(t, h.dir, first.Text) || v.read(a.token, first.Ver) != 404 || v.read(a.token, second.Ver) != 200 {
		t.Fatal("a text that was replaced is still there")
	}
	status, out = v.post(b, v.change(b, J{"item": shop, "ver": first.Ver, "over": []string{second.Ver}}), false, first)
	want(t, "an old text comes back", status, out, 400)

	// Both change it without knowing of each other: both stay, until a change names both.
	ofA, ofB, both := v.item(shop, "by A"), v.item(shop, "by B"), v.item(shop, "by the person")
	v.put(a, shop, []string{second.Ver}, ofA)
	v.put(b, shop, []string{second.Ver}, ofB)
	if v.read(a.token, ofA.Ver) != 200 || v.read(a.token, ofB.Ver) != 200 {
		t.Fatal("one of two was lost silently")
	}
	// Deleting names what it deletes, and takes nothing else away.
	del := v.change(a, J{"item": shop, "over": []string{ofA.Ver}, "gone": true})
	status, out = v.post(a, del, false)
	want(t, "delete", status, out, 200)
	v.did(a, del)
	if v.read(a.token, ofA.Ver) != 404 || v.read(a.token, ofB.Ver) != 200 {
		t.Fatal("deleting took what it did not name")
	}
	v.put(b, shop, []string{ofB.Ver}, both)

	// The same after the hub was started anew.
	h.http.CloseClientConnections()
	h.http.Close()
	h.srv.Close()
	again := newHub(t, h.dir, c)
	a.day.h, v.h = again, again
	a.day.login()
	a.token = a.day.token
	status, out = again.call("GET", "/v1/vaults/"+v.id+"/changes?after=4", a.token, nil)
	if status != 200 || out["last"] != 6.0 || len(out["changes"].([]any)) != 2 || out["changes"].([]any)[0].(J)["seq"] != 5.0 {
		t.Fatalf("changes after a restart: %d %v", status, out)
	}
	status, out = again.call("GET", "/v1/vaults/"+v.id+"/rosters?after=1", a.token, nil)
	if status != 200 || out["last"] != 2.0 || len(out["rosters"].([]any)) != 1 || out["kit"] != nil {
		t.Fatalf("rosters after a restart: %d %v", status, out)
	}
	if v.read(a.token, both.Ver) != 200 || v.read(a.token, ofB.Ver) != 404 {
		t.Fatal("items after a restart")
	}
	b.strong.h = again
	next := v.item(shop, "after the restart")
	v.put(a, shop, []string{both.Ver}, next)
}

func TestWhoMayDoWhatInAVault(t *testing.T) {
	c := &clock{t: time.Now()}
	h := newHub(t, t.TempDir(), c)
	owner, mac := pair(t, h)
	a, b, stranger := newPhone(t, owner), newPhone(t, owner), newPhone(t, owner)
	kitSign, kitOpen := h.newDevice(), h.newDevice()
	service, serviceOpen := h.newDevice(), h.newDevice()
	addAs(t, owner, service, "vault", false)
	v := newVault(t, h, a, plainMember("kit", kitSign, kitOpen))
	v.let(a, b.member())
	v.let(a, plainMember("service", service, serviceOpen))
	own, chats := vaultID(), vaultID()
	personal, open := v.item(own, "personal"), v.item(chats, "open to chats", service.kid)
	v.put(a, own, nil, personal)
	v.put(a, chats, nil, open)
	rosters, changes := "/v1/vaults/"+v.id+"/rosters", "/v1/vaults/"+v.id+"/changes"

	// A computer: its signature counts for nothing here, also when a member brings it.
	for name, by := range map[string]*device{"a computer": mac, "the owner": owner, "the everyday key": a.day, "the key for letting go": a.release, "the service": service, "a stranger's strong key": stranger.strong} {
		e := v.next(by, append(slices.Clone(v.members), stranger.member()), v.gone)
		status, out := h.call("POST", rosters, a.token, J{"rosters": []envelope.Envelope{e}})
		want(t, name+" signs a roster", status, out, 403)
		signed := by.record(envelope.RecordChange, J{"v": 1, "vault": v.id, "roster": envelope.VaultHash(v.rosters[2].Payload), "n": 1, "seen": []J{}, "items": []J{{"item": own, "over": []string{personal.Ver}, "gone": true}}})
		status, out = h.call("POST", changes, a.token, J{"record": signed, "bodies": []J{}, "again": true})
		want(t, name+" signs a change", status, out, 403)
	}
	for name, token := range map[string]string{"a computer": mac.token, "a stranger": stranger.token} {
		for _, path := range []string{rosters, changes, "/v1/vaults/" + v.id + "/bodies/" + personal.Ver} {
			status, out := h.call("GET", path, token, nil)
			want(t, name+" reads "+path, status, out, 404)
		}
		status, out := h.call("POST", changes, token, J{"record": v.change(a, J{"item": own, "over": []string{personal.Ver}, "gone": true}), "bodies": []J{}})
		want(t, name+" brings a change of a phone", status, out, 404)
	}
	// A roster that names a computer as a phone would let it in here only when it registered as one.
	if m := h.srv.store; m.vaultMember(v.parsed(t), mac.kid) != nil {
		t.Error("a computer is a member")
	}

	// The service: what is open to chats, and that something is there, but not what.
	if v.read(service.token, open.Ver) != 200 || v.read(service.token, personal.Ver) != 404 || v.read(service.token, envelope.VaultHash("nothing")) != 404 {
		t.Error("what the service may read")
	}
	status, out := h.call("GET", changes, service.token, nil)
	want(t, "the service reads the changes", status, out, 200)
	for _, path := range []string{rosters, changes, "/v1/vaults", "/v1/vaults/" + v.id + "/read", "/v1/vaults/" + v.id + "/remove"} {
		status, out := h.call("POST", path, service.token, J{})
		want(t, "the service writes "+path, status, out, 403)
	}
	status, out = h.call("GET", "/v1/vaults/joins", service.token, nil)
	want(t, "the service looks who wants in", status, out, 403)

	// The phone that signed a change brings it, no other; and only with its texts.
	e := v.change(b, J{"item": own, "ver": v.item(own, "x").Ver, "over": []string{personal.Ver}})
	status, out = v.post(a, e, false)
	want(t, "another phone brings a new change", status, out, 403)
	status, out = v.post(b, e, false)
	want(t, "a change without its text", status, out, 400)
	x := v.item(own, "x")
	e = v.change(b, J{"item": own, "ver": x.Ver, "over": []string{personal.Ver}})
	status, out = v.post(b, e, false, x, open)
	want(t, "a text too many", status, out, 400)
	status, out = v.post(b, e, false, x, x)
	want(t, "a text twice", status, out, 400)
	status, out = v.post(b, v.change(b, J{"item": own, "ver": x.Ver, "over": []string{open.Ver}}), false, x)
	want(t, "in place of another item", status, out, 400)
	for name, bad := range map[string]closedText{"a card for a stranger": v.item(own, "x", stranger.strong.kid), "a card for a phone": v.item(own, "x", b.strong.kid)} {
		status, out = v.post(b, v.change(b, J{"item": own, "ver": bad.Ver, "over": []string{personal.Ver}}), false, bad)
		want(t, name, status, out, 400)
	}
	if v.read(a.token, personal.Ver) != 200 {
		t.Fatal("what was refused changed something")
	}

	// A phone is taken out of the vault. It is still in at the hub, and tries everything it had.
	old := v.rosters[len(v.rosters)-1]
	late := v.item(own, "late")
	before := v.change(b, J{"item": own, "ver": late.Ver, "over": []string{personal.Ver}})
	if status, out := v.roster(a.strong, a.token, v.without(b.strong.kid), append(slices.Clone(v.gone), J{"kid": b.strong.kid, "last": 0})); status != 200 {
		t.Fatalf("take out: %d %v", status, out)
	}
	for _, token := range []string{b.token, b.strong.token} {
		if v.read(token, personal.Ver) != 404 {
			t.Error("a phone that is out reads")
		}
	}
	status, out = v.post(b, before, false, late)
	want(t, "a phone that is out writes", status, out, 404)
	status, out = v.post(a, before, true, late)
	want(t, "somebody brings what it wrote before", status, out, 403)
	status, out = h.call("POST", rosters, b.token, J{"rosters": []envelope.Envelope{old}})
	want(t, "it brings the roster of before", status, out, 404)
	back := v.next(b.strong, append(slices.Clone(v.members), stranger.member()), v.gone)
	status, out = h.call("POST", rosters, a.token, J{"rosters": []envelope.Envelope{back}})
	want(t, "it lets somebody in", status, out, 403)
	// What a phone had written without a connection is not closed for those who are in now.
	status, out = h.call("POST", changes, a.token, J{"record": a.strong.record(envelope.RecordChange, J{"v": 1, "vault": v.id, "roster": envelope.VaultHash(old.Payload), "n": 3, "prev": v.prev[a.strong.kid], "seen": []J{}, "items": []J{{"item": own, "over": []string{personal.Ver}, "gone": true}}}), "bodies": []J{}})
	if status != 409 || out["why"] != "roster" || out["roster"] != 4.0 {
		t.Errorf("a change by the roster of before: %d %v", status, out)
	}
	// Two phones change who is in at the same time: the second hears of the first.
	twice := v.next(a.strong, append(slices.Clone(v.members), stranger.member()), v.gone)
	v.let(a, stranger.member())
	status, out = h.call("POST", rosters, a.token, J{"rosters": []envelope.Envelope{twice}})
	if status != 409 || out["why"] != "order" || out["roster"] != 5.0 {
		t.Errorf("a second roster after the same one: %d %v", status, out)
	}
	// Taking a phone out by an old look at it would undo what the others built on.
	mine := v.item(own, "by the third phone")
	v.put(stranger, own, []string{personal.Ver}, mine)
	status, out = v.roster(a.strong, a.token, v.without(stranger.strong.kid), append(slices.Clone(v.gone), J{"kid": stranger.strong.kid, "last": 0}))
	if status != 409 || out["why"] != "late" || out["last"] != 1.0 || out["kid"] != stranger.strong.kid {
		t.Errorf("a phone is taken out before its last change: %d %v", status, out)
	}

	// Taken out at the hub, with either of its keys: nothing more, also with the other one.
	if status, out := h.call("POST", "/v1/devices/revoke", owner.token, J{"envelope": owner.sign(envelope.TypeRevoke, "*", J{"kid": stranger.day.kid}, time.Minute)}); status != 200 {
		t.Fatalf("revoke: %d %v", status, out)
	}
	if v.read(stranger.strong.token, mine.Ver) != 404 || v.read(a.token, mine.Ver) != 200 {
		t.Error("a phone whose everyday key is out reads with the other")
	}
}

// parsed is the vault's newest roster as the hub reads it, with a computer's key in a phone's place.
func (b *book) parsed(t *testing.T) *envelope.VaultRoster {
	t.Helper()
	b.h.srv.store.vaultsMu.Lock()
	defer b.h.srv.store.vaultsMu.Unlock()
	r := *b.h.srv.store.vaults.all[b.id].newest()
	return &r
}

func TestAComputerNamedAsAPhoneIsNoMember(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, mac := pair(t, h)
	a := newPhone(t, owner)
	v := newVault(t, h, a)
	// The phone was brought to sign it, or an app that is not ours did: the kind of the device still says no.
	as := &phoneIn{strong: mac, day: owner, release: h.newDevice(), open: h.newDevice()}
	v.let(a, as.member())
	for _, d := range []*device{mac, owner} {
		status, out := h.call("GET", "/v1/vaults/"+v.id+"/rosters", d.token, nil)
		want(t, "a computer reads", status, out, 404)
	}
}

func TestAVaultsServiceHasNoPartInAnythingElse(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	service := h.newDevice()
	if status, out := service.register("vault", "SETUPCODE123"); status != 409 {
		t.Fatalf("the first device: %d %v", status, out)
	}
	owner, mac := pair(t, h)
	if status, out := h.call("POST", "/v1/devices", "", J{"name": "x", "kind": "vault", "jwk": service.jwk, "enc": service.encRecord(), "strong": true}); status != 400 {
		t.Fatalf("a strong one: %d %v", status, out)
	}
	addAs(t, owner, service, "vault", false)
	other := h.newDevice()
	other.register("app", "")
	status, out := service.approve(other, "app")
	want(t, "lets a device in", status, out, 403)
	status, out = h.call("POST", "/v1/devices/revoke", service.token, J{"envelope": service.sign(envelope.TypeRevoke, "*", J{"kid": mac.kid}, time.Minute)})
	want(t, "takes a computer out", status, out, 403)
	// Also one that the list would call strong.
	if (Device{Kind: "vault", Strong: true}).ChangesDevices() {
		t.Error("a strong vault changes devices")
	}

	if status, _ := h.call("PUT", "/v1/projects/example", mac.token, J{"name": "Example"}); status != 201 {
		t.Fatal("a project")
	}
	for _, c := range [][2]string{
		{"GET", "/v1/projects"}, {"PUT", "/v1/projects/mine"}, {"POST", "/v1/projects/remove"}, {"POST", "/v1/projects/example/events"}, {"GET", "/v1/projects/example/events"},
		{"PUT", "/v1/projects/example/docs/board"}, {"GET", "/v1/projects/example/docs/board"}, {"GET", "/v1/projects/example/docs/board/history"},
		{"PUT", "/v1/projects/example/files/" + vaultID()}, {"GET", "/v1/projects/example/files/" + vaultID()}, {"DELETE", "/v1/projects/example/files/" + vaultID()},
		{"POST", "/v1/projects/example/keys"}, {"GET", "/v1/projects/example/keys"}, {"POST", "/v1/projects/example/leases/lead"}, {"GET", "/v1/projects/example/leases/lead"}, {"DELETE", "/v1/projects/example/leases/lead"},
		{"PUT", "/v1/status"}, {"GET", "/v1/status"},
	} {
		status, out := h.call(c[0], c[1], service.token, J{})
		want(t, c[0]+" "+c[1], status, out, 403)
	}
	grant := mac.record(envelope.RecordGrant, J{"project": "example", "key": vaultID(), "to": service.kid, "box": service.box()["box"]})
	status, out = h.call("POST", "/v1/projects/example/keys", mac.token, J{"grants": []envelope.Envelope{grant}})
	want(t, "a key to a project for it", status, out, 403)

	// It hears of no project, also when it asks for one; commands go to and from it.
	s := service.stream("?projects=example&after=example:0")
	s.next(t, "hello")
	status, out = h.call("POST", "/v1/projects/example/events", mac.token, J{"events": []J{{"oid": "one", "event": mac.sealed("example", "event:one", "Y2xvc2Vk")}}})
	want(t, "an event", status, out, 200)
	status, out = h.call("POST", "/v1/commands", mac.token, J{"envelope": mac.sign(envelope.TypeCmd, service.kid, service.box(), time.Minute)})
	want(t, "a command", status, out, 202)
	for {
		e, ok := <-s.events
		if !ok || e[0] == "event" || e[0] == "lease" || e[0] == "doc" {
			t.Fatalf("the service was told: %v", e)
		}
		if e[0] == "command" {
			break
		}
	}
	// Itself it may take out.
	status, out = h.call("POST", "/v1/devices/revoke", service.token, J{"envelope": service.sign(envelope.TypeRevoke, "*", J{"kid": service.kid}, time.Minute)})
	want(t, "takes itself out", status, out, 200)
}

func TestTheRecoveryKitOpensReadingForAWhile(t *testing.T) {
	c := &clock{t: time.Now()}
	h := newHub(t, t.TempDir(), c)
	owner, mac := pair(t, h)
	a, fresh := newPhone(t, owner), newPhone(t, owner)
	kitSign, kitOpen := h.newDevice(), h.newDevice()
	kit := plainMember("kit", kitSign, kitOpen)
	v := newVault(t, h, a, kit)
	item := vaultID()
	one := v.item(item, "one")
	v.put(a, item, nil, one)
	read := "/v1/vaults/" + v.id + "/read"
	ask := func(by *device, id, typ, aud string) J {
		return J{"envelope": by.sign(typ, aud, J{"vault": id}, time.Minute)}
	}

	for name, body := range map[string]J{
		"signed by the new phone itself": ask(fresh.strong, v.id, envelope.TypeVaultRead, hubID),
		"signed by a phone":              ask(a.strong, v.id, envelope.TypeVaultRead, hubID),
		"for another vault":              ask(kitSign, "v_AAAAAAAAAAAAAAAAAAAAAA", envelope.TypeVaultRead, hubID),
		"for another hub":                ask(kitSign, v.id, envelope.TypeVaultRead, "other.test"),
		"to remove it":                   ask(kitSign, v.id, envelope.TypeVaultRemove, hubID),
	} {
		status, out := h.call("POST", read, fresh.token, body)
		want(t, name, status, out, 403)
	}
	good := ask(kitSign, v.id, envelope.TypeVaultRead, hubID)
	status, out := h.call("POST", read, mac.token, good)
	want(t, "a computer with the kit", status, out, 404)
	events := a.day.stream("")
	events.next(t, "hello")
	status, out = h.call("POST", read, fresh.token, good)
	want(t, "the kit", status, out, 200)
	if e := events.next(t, "vault"); e["kit"] != true {
		t.Fatalf("the phone that is in was not told: %v", e)
	}
	status, out = h.call("POST", read, fresh.token, good)
	want(t, "the same envelope again", status, out, 403)
	if v.read(fresh.token, one.Ver) != 200 {
		t.Error("the kit does not open reading")
	}
	// Also told later, and also after a restart: a kit that somebody found shows.
	if _, out := h.call("GET", "/v1/vaults/"+v.id+"/rosters", a.token, nil); out["kit"] == nil {
		t.Error("nothing says that the kit was used")
	}
	// Reading is all: it changes nothing, and signs no change.
	status, out = v.post(fresh, v.change(fresh, J{"item": item, "over": []string{one.Ver}, "gone": true}), true)
	want(t, "writes with the kit", status, out, 404)
	status, out = h.call("POST", "/v1/vaults/"+v.id+"/changes", a.token, J{"again": true, "bodies": []J{}, "record": kitSign.record(envelope.RecordChange, J{"v": 1, "vault": v.id, "roster": envelope.VaultHash(v.rosters[0].Payload), "n": 1, "seen": []J{}, "items": []J{{"item": item, "over": []string{one.Ver}, "gone": true}}})})
	want(t, "the kit signs a change", status, out, 403)
	c.add(kitTTL + time.Second)
	if v.read(fresh.token, one.Ver) != 404 {
		t.Error("reading goes on after its time")
	}

	// The roster that the kit signs: one new phone, a new kit, and the old phone is out.
	newKit := plainMember("kit", h.newDevice(), h.newDevice())
	gone := []J{{"kid": a.strong.kid, "last": 1}, {"kid": kitSign.kid, "last": 0}}
	status, out = v.roster(kitSign, fresh.token, []J{fresh.member(), kit}, []J{{"kid": a.strong.kid, "last": 1}})
	want(t, "the old kit stays", status, out, 400)
	status, out = v.roster(kitSign, fresh.token, []J{fresh.member(), newKit}, gone)
	want(t, "recovery", status, out, 200)
	if v.read(fresh.token, one.Ver) != 200 || v.read(a.token, one.Ver) != 404 {
		t.Error("who reads after recovery")
	}
	status, out = h.call("POST", read, a.token, ask(kitSign, v.id, envelope.TypeVaultRead, hubID))
	want(t, "the old kit once more", status, out, 403)
}

func TestReadingWithAKitEndsWithThatKit(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	a, b, finder := newPhone(t, owner), newPhone(t, owner), newPhone(t, owner)
	kitSign := h.newDevice()
	kit := plainMember("kit", kitSign, h.newDevice())
	v := newVault(t, h, a, kit)
	item := vaultID()
	one := v.item(item, "one")
	v.put(a, item, nil, one)
	status, out := h.call("POST", "/v1/vaults/"+v.id+"/read", finder.token, J{"envelope": kitSign.sign(envelope.TypeVaultRead, hubID, J{"vault": v.id}, time.Minute)})
	want(t, "the kit", status, out, 200)

	// Another phone comes in, and the kit stays: so does what it opened.
	v.let(a, b.member())
	if v.read(finder.token, one.Ver) != 200 {
		t.Error("reading ends although the kit still counts")
	}
	// The person hears of it and makes a new kit.
	status, out = v.roster(a.strong, a.token, []J{a.member(), b.member(), plainMember("kit", h.newDevice(), h.newDevice())}, []J{{"kid": kitSign.kid, "last": 0}})
	want(t, "a new kit", status, out, 200)
	if v.read(finder.token, one.Ver) != 404 {
		t.Error("whoever showed the old kit reads on")
	}
	if v.read(b.token, one.Ver) != 200 {
		t.Error("a phone of the vault does not read any more")
	}
}

func TestAHubThatLostAVaultGetsItAgain(t *testing.T) {
	c := &clock{t: time.Now()}
	h := newHub(t, t.TempDir(), c)
	owner, _ := pair(t, h)
	a, b := newPhone(t, owner), newPhone(t, owner)
	v := newVault(t, h, a)
	item := vaultID()
	one, two, three := v.item(item, "one"), v.item(item, "two"), closedText{}
	var changes []envelope.Envelope
	changes = append(changes, v.put(a, item, nil, one), v.put(a, item, []string{one.Ver}, two))
	v.let(a, b.member())
	three = v.item(item, "three")
	changes = append(changes, v.put(b, item, []string{two.Ver}, three))
	if status, out := v.roster(b.strong, b.token, v.without(a.strong.kid), []J{{"kid": a.strong.kid, "last": 2}}); status != 200 {
		t.Fatalf("the first phone goes: %d %v", status, out)
	}

	// The hub goes back to a day before the second phone came: it has the first roster and nothing else.
	h.http.CloseClientConnections()
	h.http.Close()
	h.srv.Close()
	dir := filepath.Join(h.dir, "vaults", v.id)
	raw, err := os.ReadFile(filepath.Join(dir, "rosters.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	if err := errorsOf(os.WriteFile(filepath.Join(dir, "rosters.jsonl"), raw[:bytes.IndexByte(raw, '\n')+1], 0o600), os.WriteFile(filepath.Join(dir, "changes.jsonl"), nil, 0o600)); err != nil {
		t.Fatal(err)
	}
	back := newHub(t, h.dir, c)
	v.h, b.day.h = back, back
	b.day.login()
	b.token = b.day.token
	if onDisk(t, h.dir, three.Text) {
		t.Fatal("a text that no change names stays")
	}
	path := "/v1/vaults/" + v.id + "/rosters"
	status, out := back.call("GET", path, b.token, nil)
	want(t, "the phone that came later is not in", status, out, 404)
	status, out = back.call("POST", path, b.token, J{"rosters": v.rosters[2:]})
	want(t, "with one left out, signed by a phone that is not in yet", status, out, 403)
	status, out = back.call("POST", path, b.token, J{"rosters": v.rosters})
	if status != 200 || out["roster"] != 3.0 {
		t.Fatalf("all of them: %d %v", status, out)
	}
	// The changes of a phone that is out, up to its last one, with texts that nobody has any more.
	status, out = v.post(b, changes[0], false)
	want(t, "an old change as if it were new", status, out, 403)
	status, out = v.post(b, changes[1], true)
	if status != 409 || out["last"] != 0.0 || out["kid"] != a.strong.kid {
		t.Fatalf("the second before the first: %d %v", status, out)
	}
	for i, e := range changes {
		texts := []closedText{}
		if i == 2 {
			texts = append(texts, three)
		}
		status, out = v.post(b, e, true, texts...)
		if status != 200 || out["seq"] != float64(i+1) {
			t.Fatalf("change %d: %d %v", i, status, out)
		}
	}
	if v.read(b.token, three.Ver) != 200 || v.read(b.token, two.Ver) != 404 {
		t.Error("what is there again")
	}

	// A hub that knows nothing at all, and the phone that came later has all of it.
	empty := newHub(t, t.TempDir(), c)
	boss := empty.newDevice()
	boss.register("node", "SETUPCODE123")
	boss.login()
	b.strong.h, b.day.h, v.h = empty, empty, empty
	addAs(t, boss, b.strong, "app", true)
	addAs(t, boss, b.day, "app", false)
	b.token = b.day.token
	status, out = empty.call("POST", "/v1/vaults", b.token, J{"rosters": v.rosters})
	if status != 201 || out["vault"] != v.id || out["roster"] != 3.0 {
		t.Fatalf("on an empty hub: %d %v", status, out)
	}
	status, out = empty.call("POST", "/v1/vaults", b.token, J{"rosters": v.rosters})
	want(t, "once more", status, out, 200)
}

func errorsOf(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

func TestARemovedVaultStaysRemoved(t *testing.T) {
	c := &clock{t: time.Now()}
	h := newHub(t, t.TempDir(), c)
	owner, _ := pair(t, h)
	a, b := newPhone(t, owner), newPhone(t, owner)
	v := newVault(t, h, a)
	v.let(a, b.member())
	item := vaultID()
	one := v.item(item, "one")
	v.put(a, item, nil, one)
	path := "/v1/vaults/" + v.id + "/remove"
	sign := func(by *device) J {
		return J{"envelope": by.sign(envelope.TypeVaultRemove, hubID, J{"vault": v.id}, time.Minute)}
	}
	for name, by := range map[string]*device{"the everyday key": a.day, "a computer": owner, "another phone's key in this one's session": b.strong} {
		status, out := h.call("POST", path, a.token, sign(by))
		want(t, name, status, out, 403)
	}
	status, out := h.call("POST", path, a.token, sign(a.strong))
	want(t, "removed", status, out, 200)
	if onDisk(t, filepath.Join(h.dir, "vaults"), one.Text) || onDisk(t, filepath.Join(h.dir, "vaults"), one.Ver) {
		t.Error("something of it is left")
	}
	// The other phone still has all of it, and would send it again.
	for i := range 2 {
		status, out = h.call("POST", "/v1/vaults", b.token, J{"rosters": v.rosters})
		if e, _ := out["envelope"].(J); status != 410 || e["kid"] != a.strong.kid {
			t.Fatalf("sent again (%d): %d %v", i, status, out)
		}
		status, out = h.call("GET", "/v1/vaults/"+v.id+"/rosters", b.token, nil)
		want(t, "read", status, out, 410)
		if i == 0 {
			h.http.CloseClientConnections()
			h.http.Close()
			h.srv.Close()
			h = newHub(t, h.dir, c)
			b.day.h = h
			b.day.login()
			b.token = b.day.token
		}
	}
}

func TestAVaultHasLimits(t *testing.T) {
	c := &clock{t: time.Now()}
	h := newHub(t, t.TempDir(), c)
	owner, _ := pair(t, h)
	a, b := newPhone(t, owner), newPhone(t, owner)
	h.srv.store.vaults.max = vaultQuota{vaults: 3, vaultsOf: 2, items: 2, itemBytes: 32 << 20, rosters: 2, changes: 5, recordBytes: 16 << 20, allRecordBytes: 32 << 20}
	v := newVault(t, h, a)
	newVault(t, h, a)
	third := &book{t: t, h: h, n: map[string]int64{}, prev: map[string]string{}}
	status, out := third.roster(a.strong, a.token, []J{a.member()}, nil)
	want(t, "a third vault of one phone", status, out, 507)
	newVault(t, h, b)
	status, out = third.roster(b.strong, b.token, []J{b.member()}, nil)
	want(t, "a fourth in all", status, out, 507)
	if left, _ := os.ReadDir(filepath.Join(h.dir, "vaults")); len(left) != 3 {
		t.Errorf("%d folders", len(left))
	}

	one, two, more := vaultID(), vaultID(), vaultID()
	first := v.item(one, "one")
	v.put(a, one, nil, first)
	v.put(a, two, nil, v.item(two, "two"))
	x := v.item(more, "three")
	e := v.change(a, J{"item": more, "ver": x.Ver, "over": []string{}})
	status, out = v.post(a, e, false, x)
	want(t, "a third item", status, out, 507)
	h.srv.store.vaults.max.itemBytes = 10
	big := v.item(one, strings.Repeat("larger", 10))
	status, out = v.post(a, v.change(a, J{"item": one, "ver": big.Ver, "over": []string{first.Ver}}), false, big)
	want(t, "more bytes than fit", status, out, 507)
	// Deleting goes on when it is full.
	e = v.change(a, J{"item": one, "over": []string{first.Ver}, "gone": true})
	status, out = v.post(a, e, false)
	want(t, "deleting", status, out, 200)
	v.did(a, e)
	h.srv.store.vaults.max.itemBytes = 32 << 20
	for _, small := range []*int64{&h.srv.store.vaults.max.recordBytes, &h.srv.store.vaults.max.allRecordBytes} {
		was := *small
		*small = 100
		status, out = v.post(a, v.change(a, J{"item": more, "ver": x.Ver, "over": []string{}}), false, x)
		want(t, "more records than fit", status, out, 507)
		status, out = v.roster(a.strong, a.token, append(slices.Clone(v.members), b.member()), nil)
		want(t, "a roster more than fits", status, out, 507)
		*small = was
	}
	v.put(a, more, nil, x)
	y := v.item(more, "a newer one")
	v.put(a, more, []string{x.Ver}, y)
	status, out = v.post(a, v.change(a, J{"item": more, "over": []string{y.Ver}, "gone": true}), false)
	want(t, "a sixth change", status, out, 507)
	v.let(a, b.member())
	status, out = v.roster(a.strong, a.token, v.without(b.strong.kid), []J{{"kid": b.strong.kid, "last": 0}})
	want(t, "a third roster", status, out, 507)

	// Those who want in, one for each, and not longer than ten minutes.
	join := func(p *phoneIn, by *device, token string) (int, J) {
		return h.call("POST", "/v1/vaults/joins", token, J{"record": by.record(envelope.RecordJoin, J{"v": 1, "role": "phone", "jwk": by.jwk, "day": p.day.jwk, "release": p.release.jwk, "open": J{"alg": "p256", "key": p.open.jwk}})})
	}
	status, out = join(b, b.strong, a.token)
	want(t, "somebody else brings it", status, out, 403)
	status, out = join(b, owner, owner.token)
	want(t, "a computer says it is a phone", status, out, 403)
	for range 2 {
		status, out = join(b, b.strong, b.token)
		want(t, "wants in", status, out, 200)
	}
	if _, out := h.call("GET", "/v1/vaults/joins", a.token, nil); len(out["records"].([]any)) != 1 {
		t.Errorf("who wants in: %v", out)
	}
	c.add(joinTTL + time.Second)
	if _, out := h.call("GET", "/v1/vaults/joins", a.token, nil); len(out["records"].([]any)) != 0 {
		t.Errorf("who wanted in ten minutes ago: %v", out)
	}
}

func TestWhatACrashLeavesOfAVaultGoes(t *testing.T) {
	c := &clock{t: time.Now()}
	h := newHub(t, t.TempDir(), c)
	owner, _ := pair(t, h)
	a, b := newPhone(t, owner), newPhone(t, owner)
	v := newVault(t, h, a)
	item := vaultID()
	one := v.item(item, "one")
	v.put(a, item, nil, one)
	h.http.Close()
	h.srv.Close()
	dir := filepath.Join(h.dir, "vaults", v.id)
	stray := v.item(item, "written, and then the power went")
	started := filepath.Join(h.dir, "vaults", "v_AAAAAAAAAAAAAAAAAAAAAA", "items")
	files := map[string][]byte{filepath.Join(dir, "items", stray.Ver): []byte(stray.Text)}
	if err := os.MkdirAll(started, 0o700); err != nil {
		t.Fatal(err)
	}
	for path, raw := range files {
		if err := os.WriteFile(path, raw, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for name, half := range map[string]string{"changes.jsonl": `{"seq":2,"at":1,"new":[{"ver":"` + stray.Ver, "rosters.jsonl": `{"at":1,"had":1,"record":{"v":1`} {
		f, err := os.OpenFile(filepath.Join(dir, name), os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = f.WriteString(half)
		_ = f.Close()
	}
	again := newHub(t, h.dir, c)
	v.h, a.day.h = again, again
	a.day.login()
	a.token = a.day.token
	if onDisk(t, h.dir, stray.Text) || onDisk(t, h.dir, stray.Ver) {
		t.Error("what never counted is still there")
	}
	if _, err := os.Stat(filepath.Dir(started)); !os.IsNotExist(err) {
		t.Errorf("a vault without a roster is still there: %v", err)
	}
	if v.read(a.token, one.Ver) != 200 {
		t.Error("what counted is gone")
	}
	v.put(a, item, []string{one.Ver}, v.item(item, "two"))
	v.let(a, b.member())

	// A roster that somebody changed on the disk does not count, and the hub says so instead of going on without it.
	again.http.Close()
	again.srv.Close()
	path := filepath.Join(dir, "rosters.jsonl")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, bytes.Replace(raw, []byte(`"payload":"`), []byte(`"payload":"AAAA`), 1), 0o600); err != nil {
		t.Fatal(err)
	}
	if s, err := OpenStore(h.dir); err == nil {
		s.Close()
		t.Error("a changed roster counts")
	}
}

func TestVaultFilesAreForTheHubOnly(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	a := newPhone(t, owner)
	v := newVault(t, h, a)
	item := vaultID()
	v.put(a, item, nil, v.item(item, "one"))
	modes := map[bool]fs.FileMode{true: 0o700, false: 0o600}
	seen := map[string]bool{}
	err := filepath.WalkDir(filepath.Join(h.dir, "vaults"), func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err == nil && info.Mode().Perm() != modes[d.IsDir()] {
			t.Errorf("%s: %v", path, info.Mode())
		}
		seen[filepath.Base(path)] = true
		return err
	})
	if err != nil || !seen["rosters.jsonl"] || !seen["changes.jsonl"] || !seen["items"] {
		t.Errorf("%v %v", err, slices.Collect(maps.Keys(seen)))
	}
}
