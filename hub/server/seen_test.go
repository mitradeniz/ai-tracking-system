package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// row is a device as the list that "by" gets has it.
func (h *hub) row(by, d *device) map[string]any {
	h.t.Helper()
	status, out := h.call("GET", "/v1/devices", by.token, nil)
	if status != http.StatusOK {
		h.t.Fatalf("the list: %d", status)
	}
	for _, x := range out["devices"].([]any) {
		if row := x.(map[string]any); row["kid"] == d.kid {
			return row
		}
	}
	h.t.Fatalf("%s is not in the list", d.kid)
	return nil
}

// becomes waits until the list says that a device is connected, or is not.
func (h *hub) becomes(by, d *device, online bool) map[string]any {
	h.t.Helper()
	for end := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		row := h.row(by, d)
		if row["online"] == online {
			return row
		}
		if time.Now().After(end) {
			h.t.Fatalf("online is not %v: %v", online, row)
		}
	}
}

func (h *hub) seenAt(row map[string]any, want time.Time) {
	h.t.Helper()
	if at, _ := row["seenAt"].(float64); int64(at) != want.UnixMilli() {
		h.t.Fatalf("seen at %v, not %d", row["seenAt"], want.UnixMilli())
	}
}

func TestTheListSaysWhoIsConnectedAndWhenTheOthersWereSeen(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	// A request is enough to be seen, and only a stream is a connection.
	h.row(node, owner)
	asked := h.clock.now()
	h.clock.add(time.Minute)
	h.seenAt(h.becomes(owner, node, false), asked)

	open := node.stream("")
	row := h.becomes(owner, node, true)
	if _, there := row["seenAt"]; there {
		t.Fatalf("a time for one that is connected: %v", row)
	}
	h.clock.add(time.Hour)
	left := h.clock.now()
	open.res.Body.Close()
	h.seenAt(h.becomes(owner, node, false), left)
	h.clock.add(time.Hour)
	h.seenAt(h.row(owner, node), left)

	// The clock was set back meanwhile: nobody was seen in time to come.
	h.srv.mu.Lock()
	h.srv.seen[node.kid] = h.clock.now().Add(time.Hour).UnixMilli()
	h.srv.mu.Unlock()
	h.seenAt(h.row(owner, node), h.clock.now())
}

func TestOnlyApprovedDevicesAreToldWhoIsConnected(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	waits, out := h.newDevice(), h.newDevice()
	_, registered := waits.register("app", "")
	out.register("app", "")
	if status, answer := owner.approve(out, "app"); status != http.StatusOK {
		t.Fatalf("approve: %d %v", status, answer)
	}
	out.login()
	h.row(out, owner)
	status, revoked := h.call("POST", "/v1/devices/revoke", owner.token, map[string]any{"envelope": owner.sign("device.revoke", "*", map[string]any{"kid": out.kid}, time.Minute)})
	if status != http.StatusOK {
		t.Fatalf("revoke: %d %v", status, revoked)
	}

	// Without a session, with one that is made up, waiting, and taken out.
	for name, token := range map[string]string{"nobody": "", "made up": "x", "taken out": out.token} {
		if status, answer := h.call("GET", "/v1/devices", token, nil); status != http.StatusUnauthorized || answer["devices"] != nil {
			t.Fatalf("%s: %d %v", name, status, answer)
		}
	}
	if status, _ := h.call("POST", "/v1/auth/challenge", "", map[string]any{"kid": waits.kid}); status == http.StatusOK {
		t.Fatal("a device that waits could sign in")
	}
	// What anybody may ask says nothing of it, and of devices that are not in the list says nothing either.
	_, health := h.call("GET", "/v1/health", "", nil)
	for name, answer := range map[string]map[string]any{"health": health, "register": registered, "waits": h.row(owner, waits), "out": h.row(owner, out)} {
		raw, _ := json.Marshal(answer)
		if strings.Contains(string(raw), "online") || strings.Contains(string(raw), "seenAt") {
			t.Fatalf("%s: %s", name, raw)
		}
	}
	// Nothing is kept of the one that is out, and the registry's own file has none of it.
	h.srv.SaveSeen()
	seen, _ := os.ReadFile(h.srv.seenPath())
	if strings.Contains(string(seen), out.kid) || !strings.Contains(string(seen), node.kid) && !strings.Contains(string(seen), owner.kid) {
		t.Fatalf("kept: %s", seen)
	}
	registry, _ := os.ReadFile(filepath.Join(h.dir, "devices.json"))
	if strings.Contains(string(registry), "online") || strings.Contains(string(registry), "seenAt") {
		t.Fatalf("the registry: %s", registry)
	}
}

func TestWhenDevicesWereSeenIsWrittenSeldomAndOutlivesARestart(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	written := func() map[string]int64 {
		t.Helper()
		seen := map[string]int64{}
		if err := readJSON(h.srv.seenPath(), &seen); err != nil {
			t.Fatal(err)
		}
		return seen
	}
	h.srv.SaveSeen()
	h.srv.mu.Lock()
	h.srv.seenSaved = h.clock.now()
	h.srv.mu.Unlock()
	if err := os.Remove(h.srv.seenPath()); err != nil {
		t.Fatal(err)
	}
	// Many requests, over nine minutes: not one write.
	for range 90 {
		h.clock.add(6 * time.Second)
		h.row(node, owner)
	}
	if got := written(); len(got) != 0 {
		t.Fatalf("written after nine minutes: %v", got)
	}
	h.clock.add(time.Minute)
	h.row(node, owner)
	at := h.clock.now().UnixMilli()
	if got := written()[node.kid]; got != at {
		t.Fatalf("written after ten minutes: %d, not %d", got, at)
	}
	h.clock.add(time.Minute)
	h.row(node, owner)
	last := h.clock.now()
	if got := written()[node.kid]; got != at {
		t.Fatalf("written again a minute later: %d", got)
	}

	// It writes when it stops, so a restart loses nothing.
	h = h.restart(owner)
	h.clock.add(time.Hour)
	h.seenAt(h.row(owner, node), last)

	// A damaged file: the hub starts, says that it does not know, and goes on noting.
	for _, content := range []string{"{", "null", `{"x":"y"}`} {
		path := h.srv.seenPath()
		h.http.CloseClientConnections()
		h.http.Close()
		h.srv.Close()
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		h = newHub(t, h.dir, h.clock)
		owner.h, node.h = h, h
		owner.login()
		row := h.row(owner, node)
		if _, there := row["seenAt"]; there || row["online"] != false {
			t.Fatalf("after %q: %v", content, row)
		}
	}
	// One that cannot be written disturbs nobody.
	if err := os.Remove(h.srv.seenPath()); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(h.srv.seenPath(), "x"), 0o700); err != nil {
		t.Fatal(err)
	}
	h.clock.add(seenEvery)
	h.row(owner, node)
}
