package server

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// status: how a computer is doing, closed for one device.
func (d *device) status(to *device) envelope.Envelope {
	return d.record(envelope.RecordStatus, map[string]any{"to": to.kid, "box": d.box()["box"]})
}

func (d *device) says(records ...envelope.Envelope) int {
	status, _ := d.h.call("PUT", "/v1/status", d.token, map[string]any{"records": append([]envelope.Envelope{}, records...)})
	return status
}

// hears: the payloads of what the computers said to this device.
func (d *device) hears() []string {
	d.h.t.Helper()
	status, out := d.h.call("GET", "/v1/status", d.token, nil)
	if status != http.StatusOK {
		d.h.t.Fatalf("status: %d", status)
	}
	got := []string{}
	for _, r := range out["records"].([]any) {
		got = append(got, r.(map[string]any)["payload"].(string))
	}
	return got
}

func (h *hub) app(by *device) *device {
	h.t.Helper()
	phone := h.newDevice()
	phone.register("app", "")
	if status, out := by.approve(phone, "app"); status != http.StatusOK {
		h.t.Fatalf("approve: %d %v", status, out)
	}
	phone.login()
	return phone
}

func TestAComputerSaysHowItIsDoing(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.app(owner)
	theirs, phones := owner.stream(""), phone.stream("")

	first, forPhone := node.status(owner), node.status(phone)
	if got := node.says(first, forPhone); got != http.StatusOK {
		t.Fatalf("said: %d", got)
	}
	// The other computer is told at once, and of its own only.
	if rec := theirs.next(t, "status")["record"].(map[string]any); rec["payload"] != first.Payload || rec["kid"] != node.kid {
		t.Fatalf("told: %v", rec)
	}
	for d, want := range map[*device]string{owner: first.Payload, phone: forPhone.Payload} {
		if got := d.hears(); len(got) != 1 || got[0] != want {
			t.Fatalf("heard: %d", len(got))
		}
	}
	if got := node.hears(); len(got) != 0 {
		t.Fatalf("its own: %d", len(got))
	}
	// A phone is not woken up for it: the next thing it is told of is something else.
	owner.says(owner.status(phone))
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	h.call("PUT", "/v1/projects/p/docs/board", owner.token, map[string]any{"base": 0, "body": owner.sealed("p", "doc:board", "Y2xvc2Vk")})
	for e := range phones.events {
		if e[0] == "status" {
			t.Fatal("a phone was told")
		}
		if e[0] == "doc" {
			break
		}
	}

	// What it says now takes the place of all of it: the phone is left out.
	h.clock.add(1e9)
	second := node.status(owner)
	node.says(second)
	if got := owner.hears(); len(got) != 1 || got[0] != second.Payload {
		t.Fatal("not the newest")
	}
	if got := phone.hears(); len(got) != 1 {
		t.Fatalf("left out, and %d are there", len(got))
	}
	if node.says(); len(owner.hears()) != 0 {
		t.Fatal("nothing is said any more")
	}
	// Nothing of it is on the disk.
	node.says(second)
	_ = filepath.WalkDir(h.dir, func(p string, d os.DirEntry, _ error) error {
		if raw, err := os.ReadFile(p); err == nil && (strings.Contains(string(raw), second.Payload) || strings.Contains(string(raw), second.Sig)) {
			t.Errorf("in %s", d.Name())
		}
		return nil
	})
}

func TestOnlyAComputersOwnClosedStatusIsTaken(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone, stranger := h.app(owner), h.newDevice()
	if got := phone.says(phone.status(owner)); got != http.StatusForbidden {
		t.Fatalf("a phone: %d", got)
	}
	open := node.record(envelope.RecordStatus, map[string]any{"to": owner.kid, "box": map[string]any{"cpu": 5}})
	large := node.record(envelope.RecordStatus, map[string]any{"to": owner.kid, "box": node.box()["box"], "more": strings.Repeat("x", maxStatusBytes)})
	for name, e := range map[string]envelope.Envelope{
		"of another computer": owner.status(node),
		"of another kind":     node.record(envelope.RecordResult, map[string]any{"to": owner.kid, "box": node.box()["box"]}),
		"not closed":          open,
		"too large":           large,
	} {
		if got := node.says(node.status(owner), e); got != http.StatusBadRequest {
			t.Errorf("%s: %d", name, got)
		}
	}
	if status, _ := h.call("PUT", "/v1/status", node.token, map[string]any{}); status != http.StatusBadRequest {
		t.Errorf("no list: %d", status)
	}
	many := make([]envelope.Envelope, maxStatuses+1)
	for i := range many {
		many[i] = open
	}
	if got := node.says(many...); got != http.StatusBadRequest {
		t.Errorf("too many: %d", got)
	}
	for _, method := range []string{"GET", "PUT"} {
		if status, _ := h.call(method, "/v1/status", "", nil); status != http.StatusUnauthorized {
			t.Errorf("%s without a session: %d", method, status)
		}
	}
	if len(owner.hears()) != 0 {
		t.Fatal("something of it was kept")
	}
	// One for a device that is not in is left out; the others are kept.
	if got := node.says(node.status(owner), node.status(stranger)); got != http.StatusOK || len(owner.hears()) != 1 {
		t.Fatalf("with a stranger: %d", got)
	}
}

func TestOfADeviceThatWasTakenOutNoStatusStays(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	phone := h.app(owner)
	node.says(node.status(owner), node.status(phone))
	owner.says(owner.status(node), owner.status(phone))
	h.call("POST", "/v1/devices/revoke", owner.token, map[string]any{"envelope": owner.sign("device.revoke", "*", map[string]any{"kid": node.kid}, 60e9)})
	if got := owner.hears(); len(got) != 0 {
		t.Fatalf("it is still heard: %d", len(got))
	}
	if got := phone.hears(); len(got) != 1 {
		t.Fatalf("the other computer: %d", len(got))
	}
	h.srv.mu.Lock()
	defer h.srv.mu.Unlock()
	if _, there := h.srv.statuses[owner.kid][node.kid]; there || h.srv.statuses[node.kid] != nil {
		t.Fatal("kept")
	}
}

// With -race: whoever is told is read from what this request has for itself, not from what the hub shares by then.
func TestDevicesAreTakenOutWhileAComputerSaysHowItIsDoing(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	records := []envelope.Envelope{node.status(owner)}
	others := make([]*device, 24)
	for i := range others {
		others[i] = h.newDevice()
		others[i].register("node", "")
		if status, out := owner.approve(others[i], "node"); status != http.StatusOK {
			t.Fatalf("approve: %d %v", status, out)
		}
		records = append(records, node.status(others[i]))
	}
	done := make(chan struct{})
	var saying sync.WaitGroup
	said := make([]int, 4)
	for i := range said {
		saying.Go(func() {
			for {
				select {
				case <-done:
					return
				default:
					if node.says(records...) == http.StatusOK {
						said[i]++
					}
				}
			}
		})
	}
	for _, d := range others {
		status, out := h.call("POST", "/v1/devices/revoke", owner.token, map[string]any{"envelope": owner.sign("device.revoke", "*", map[string]any{"kid": d.kid}, time.Minute)})
		if status != http.StatusOK {
			t.Errorf("revoke: %d %v", status, out)
		}
	}
	close(done)
	saying.Wait()
	for i, n := range said {
		if n == 0 {
			t.Errorf("%d said nothing meanwhile", i)
		}
	}
	// The hub goes on, and has only what is for those that are still in.
	if got := node.says(records...); got != http.StatusOK || len(owner.hears()) != 1 {
		t.Fatalf("afterwards: %d", got)
	}
	h.srv.mu.Lock()
	defer h.srv.mu.Unlock()
	if n := len(h.srv.statuses[node.kid]); n != 1 {
		t.Fatalf("kept for %d devices", n)
	}
}
