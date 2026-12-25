package server

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

func (d *device) removes(project string) (int, map[string]any) {
	d.h.t.Helper()
	return d.sends(d.sign(envelope.TypeRemove, hubID, map[string]any{"project": project}, time.Minute))
}

func (d *device) sends(env envelope.Envelope) (int, map[string]any) {
	d.h.t.Helper()
	return d.h.call("POST", "/v1/projects/remove", d.token, map[string]any{"envelope": env})
}

// strong: a phone whose key asks for the person.
func (h *hub) strong(by *device) *device {
	h.t.Helper()
	d := h.newDevice()
	h.call("POST", "/v1/devices", "", map[string]any{"name": "finger", "kind": "app", "jwk": d.jwk, "enc": d.encRecord(), "strong": true})
	env := by.sign(envelope.TypeTrust, "*", map[string]any{"device": map[string]any{"kid": d.kid, "name": "finger", "kind": "app", "jwk": d.jwk, "strong": true}}, time.Minute)
	if status, out := h.call("POST", "/v1/devices/approve", by.token, map[string]any{"envelope": env}); status != 200 {
		h.t.Fatalf("approve: %d %v", status, out)
	}
	d.login()
	return d
}

func (h *hub) projects(d *device) []string {
	h.t.Helper()
	_, out := h.call("GET", "/v1/projects", d.token, nil)
	ids := []string{}
	for _, p := range out["projects"].([]any) {
		ids = append(ids, p.(map[string]any)["id"].(string))
	}
	return ids
}

// The case it was made for: the only computer that shared a project was taken out, and its project stays in the list.
func TestAProjectThatNobodySharesIsRemovedForGood(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	finger := h.strong(owner)
	h.project(owner, "stays")
	h.project(node, "left")
	node.post("left", 0, 3, 100)
	if status, out := h.call("PUT", "/v1/projects/left/docs/board", node.token, map[string]any{"base": 0, "body": node.sealed("left", "doc:board", "Ym9hcmQ")}); status != 200 {
		t.Fatalf("board: %d %v", status, out)
	}
	if err := h.srv.store.PutFile("left", fileID(1), node.kid, []byte("{}"), h.clock.now()); err != nil {
		t.Fatal(err)
	}
	if err := h.srv.store.PutGrants("left", []Grant{{From: node.kid, To: owner.kid, Key: "k"}}); err != nil {
		t.Fatal(err)
	}
	h.call("POST", "/v1/projects/left/leases/lead", node.token, map[string]any{"ttlMs": 60000})

	// Its computer is in: nobody else removes it, and the answer says which computer it is.
	for _, d := range []*device{owner, finger} {
		if status, out := d.removes("left"); status != 409 || !reflect.DeepEqual(out["computers"], []any{node.kid}) {
			t.Fatalf("still shared: %d %v", status, out)
		}
	}
	if status, _ := owner.revoke(node.kid); status != 200 {
		t.Fatalf("revoke: %d", status)
	}
	if got := h.projects(finger); !reflect.DeepEqual(got, []string{"left", "stays"}) {
		t.Fatalf("a revocation alone removes nothing: %v", got)
	}
	told := owner.stream("")
	told.next(t, "hello")
	if status, out := finger.removes("left"); status != 200 || out["state"] != "removed" {
		t.Fatalf("remove: %d %v", status, out)
	}
	if e := told.next(t, "project"); e["project"] != "left" || e["state"] != "removed" {
		t.Fatalf("told: %v", e)
	}
	for _, at := range []string{"events/left.jsonl", "docs/left", "files/left", "keys/left.json"} {
		if _, err := os.Stat(filepath.Join(h.dir, at)); !os.IsNotExist(err) {
			t.Errorf("%s is still there: %v", at, err)
		}
	}
	if status, out := finger.removes("left"); status != 404 {
		t.Fatalf("again: %d %v", status, out)
	}
	if raw, _ := os.ReadFile(filepath.Join(h.dir, "audit.jsonl")); !strings.Contains(string(raw), "removed a project") {
		t.Fatal("not in the log")
	}
	h = h.restart(owner, finger)
	if got := h.projects(owner); !reflect.DeepEqual(got, []string{"stays"}) {
		t.Fatalf("after a restart: %v", got)
	}
	// Made again it is a new one, and its time says so: what a computer had sent has to go again.
	h.clock.add(time.Second)
	status, out := h.call("PUT", "/v1/projects/left", owner.token, map[string]any{"name": "left"})
	if at := out["project"].(map[string]any)["createdAt"]; status != 201 || at != float64(h.clock.now().UnixMilli()) {
		t.Fatalf("made again: %d %v", status, out)
	}
	if _, last, _ := h.srv.store.EventsAfter("left", 0, 10); last != 0 {
		t.Fatalf("it has %d events of the old one", last)
	}
}

// Each kind of thing that a computer can have in a project says that it may still share it, one that is off now too.
func TestAProjectThatIsStillSharedIsNotRemoved(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	finger := h.strong(owner)
	other := h.joins(owner, "node")
	has := map[string]func(id string) error{
		"made":  func(id string) error { h.project(other, id); return nil },
		"event": func(id string) error { h.project(node, id); other.post(id, 0, 1, 10); return nil },
		"document": func(id string) error {
			h.project(node, id)
			_, err := h.srv.store.PutDoc(id, "board", 0, text(10), other.kid, 1)
			return err
		},
		"key": func(id string) error {
			h.project(node, id)
			return h.srv.store.PutGrants(id, []Grant{{From: other.kid, To: owner.kid, Key: "k"}})
		},
		"lease": func(id string) error {
			h.project(node, id)
			h.call("POST", "/v1/projects/"+id+"/leases/lead", other.token, map[string]any{"ttlMs": 60000})
			return nil
		},
	}
	for id, make := range has {
		if err := make(id); err != nil {
			t.Fatal(err)
		}
	}
	if status, _ := owner.revoke(node.kid); status != 200 {
		t.Fatal("revoke")
	}
	for id := range has {
		for _, d := range []*device{owner, finger} {
			if status, out := d.removes(id); status != 409 || !reflect.DeepEqual(out["computers"], []any{other.kid}) {
				t.Errorf("%s: %d %v", id, status, out)
			}
		}
		if !h.srv.store.HasProject(id) {
			t.Errorf("%s is gone", id)
		}
	}
	// The computer that has something in it itself may: its app says that it is not open there any more.
	if status, out := other.removes("event"); status != 200 {
		t.Fatalf("its own: %d %v", status, out)
	}
	// A lease that has run out says nothing.
	h.clock.add(2 * time.Minute)
	if status, out := finger.removes("lease"); status != 200 {
		t.Fatalf("not managed any more: %d %v", status, out)
	}
}

// What a phone has in a project is no reason to keep it: it shares none.
func TestAPhoneKeepsNoProject(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	h.project(node, "left")
	if err := h.srv.store.PutGrants("left", []Grant{{From: phone.kid, To: owner.kid, Key: "k"}}); err != nil {
		t.Fatal(err)
	}
	if status, _ := owner.revoke(node.kid); status != 200 {
		t.Fatal("revoke")
	}
	if status, out := owner.removes("left"); status != 200 {
		t.Fatalf("remove: %d %v", status, out)
	}
}

// As with taking a device out: who may, and only with a signature made for this, for this hub, once.
func TestOnlyComputersAndStrongKeysRemoveAProject(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.phone(owner)
	h.project(node, "left")
	h.project(node, "next")
	if status, _ := owner.revoke(node.kid); status != 200 {
		t.Fatal("revoke")
	}
	named := map[string]any{"project": "left"}
	good := owner.sign(envelope.TypeRemove, hubID, named, time.Minute)
	for what, try := range map[string]struct {
		by   *device
		env  envelope.Envelope
		want int
	}{
		"a phone without a strong key":    {phone, phone.sign(envelope.TypeRemove, hubID, named, time.Minute), 403},
		"a phone with another's envelope": {phone, good, 403},
		"a device that was taken out":     {node, node.sign(envelope.TypeRemove, hubID, named, time.Minute), 401},
		"for another hub":                 {owner, owner.sign(envelope.TypeRemove, "other.hub", named, time.Minute), 400},
		"for everybody":                   {owner, owner.sign(envelope.TypeRemove, "*", named, time.Minute), 400},
		"signed for something else":       {owner, owner.sign(envelope.TypeRevoke, hubID, map[string]any{"kid": phone.kid, "project": "left"}, time.Minute), 400},
		"no id":                           {owner, owner.sign(envelope.TypeRemove, hubID, map[string]any{"project": "../left"}, time.Minute), 400},
		"too old":                         {owner, owner.sign(envelope.TypeRemove, hubID, named, -time.Minute), 400},
	} {
		if status, out := try.by.sends(try.env); status != try.want {
			t.Errorf("%s: %d %v", what, status, out)
		}
	}
	if status, _ := h.call("POST", "/v1/projects/remove", "", map[string]any{"envelope": good}); status != 401 {
		t.Errorf("without a session: %d", status)
	}
	if got := h.projects(owner); !reflect.DeepEqual(got, []string{"left", "next"}) {
		t.Fatalf("something is gone: %v", got)
	}
	if status, out := owner.sends(good); status != 200 {
		t.Fatalf("remove: %d %v", status, out)
	}
	// The same signature does not remove one that is made again under that id.
	h.project(owner, "left")
	if status, out := owner.sends(good); status != 400 || out["error"] != "replayed" {
		t.Fatalf("replayed: %d %v", status, out)
	}
}
