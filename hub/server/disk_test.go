//go:build unix

package server

import (
	"bytes"
	"encoding/json"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"testing"
)

// room lets no file grow past "bytes" while "do" runs: a write that crosses it stops in the middle, as on
// a full disk.
func room(t *testing.T, bytes int64, do func()) {
	t.Helper()
	signal.Ignore(syscall.SIGXFSZ)
	var before syscall.Rlimit
	if err := syscall.Getrlimit(syscall.RLIMIT_FSIZE, &before); err != nil {
		t.Fatal(err)
	}
	now := before
	now.Cur = uint64(bytes)
	if err := syscall.Setrlimit(syscall.RLIMIT_FSIZE, &now); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := syscall.Setrlimit(syscall.RLIMIT_FSIZE, &before); err != nil {
			t.Fatal(err)
		}
	}()
	do()
}

func size(t *testing.T, file string) int64 {
	t.Helper()
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	return info.Size()
}

// wholeLines: every line of the file is JSON, and the last one ends.
func wholeLines(t *testing.T, file string) int {
	t.Helper()
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) > 0 && raw[len(raw)-1] != '\n' {
		t.Fatalf("%s ends in the middle of a line", file)
	}
	lines := bytes.Split(bytes.TrimSuffix(raw, []byte("\n")), []byte("\n"))
	for i, l := range lines {
		if !json.Valid(l) {
			t.Fatalf("%s: line %d is broken: %s", file, i+1, l)
		}
	}
	return len(lines)
}

func TestAFullDiskLeavesNoHalfLines(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "Demo"})
	post := func(oids ...string) (int, map[string]any) {
		events := []map[string]any{}
		for _, oid := range oids {
			events = append(events, map[string]any{"oid": oid, "event": node.sealed("demo", "event:"+oid, "b25l")})
		}
		return h.call("POST", "/v1/projects/demo/events", node.token, map[string]any{"events": events})
	}
	put := func(base int) (int, map[string]any) {
		return h.call("PUT", "/v1/projects/demo/docs/board", node.token, map[string]any{"base": base, "body": node.sealed("demo", "doc:board", "Ym9hcmQ")})
	}
	if status, out := post("e1"); status != 200 {
		t.Fatalf("event: %d %v", status, out)
	}
	if status, out := put(0); status != 200 {
		t.Fatalf("doc: %d %v", status, out)
	}
	events, board := filepath.Join(dir, "events", "demo.jsonl"), filepath.Join(dir, "docs", "demo", "board.jsonl")
	line := size(t, events)

	// Room for one more event and half of the next.
	stream := owner.stream("?projects=demo")
	stream.next(t, "hello")
	room(t, 2*line+line/2, func() {
		if status, _ := post("e2", "e3"); status != 500 {
			t.Fatalf("events that were not saved: %d", status)
		}
	})
	// All of a request or nothing of it.
	if n := wholeLines(t, events); n != 1 {
		t.Fatalf("%d events are saved, not 1", n)
	}
	room(t, size(t, board)+20, func() {
		if status, _ := put(1); status != 500 {
			t.Fatalf("a document that was not saved: %d", status)
		}
	})
	if n := wholeLines(t, board); n != 1 {
		t.Fatalf("%d revisions are saved, not 1", n)
	}

	// With room again everything goes on, and each thing is there once.
	if status, out := post("e2", "e3"); status != 200 || out["accepted"].(float64) != 2 || out["last"].(float64) != 3 {
		t.Fatalf("events again: %d %v", status, out)
	}
	for _, oid := range []string{"e2", "e3"} {
		if got := stream.next(t, "event"); got["oid"] != oid {
			t.Fatalf("told: %v, not %s", got, oid)
		}
	}
	if status, out := put(1); status != 200 || out["rev"].(float64) != 2 {
		t.Fatalf("doc again: %d %v", status, out)
	}

	// And the hub starts on what it wrote.
	h.http.CloseClientConnections()
	h.http.Close()
	h.srv.Close()
	h2 := newHub(t, dir, nil)
	owner.h = h2
	owner.login()
	if _, got := h2.call("GET", "/v1/projects/demo/events", owner.token, nil); got["last"].(float64) != 3 {
		t.Fatalf("events after a restart: %v", got)
	}
	if _, doc := h2.call("GET", "/v1/projects/demo/docs/board", owner.token, nil); doc["rev"].(float64) != 2 {
		t.Fatalf("doc after a restart: %v", doc)
	}
}

func TestAFullDiskChangesNoDevice(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	owner, node := pair(t, h)
	devices := filepath.Join(dir, "devices.json")
	before, _ := os.ReadFile(devices)
	revoke := func() (int, map[string]any) {
		return h.call("POST", "/v1/devices/revoke", owner.token, map[string]any{"envelope": owner.sign("device.revoke", "*", map[string]any{"kid": node.kid}, 60e9)})
	}
	newcomer := h.newDevice()
	room(t, 100, func() {
		// Not said to be done when it is not: the person has to know that the hub still lets the device in.
		if status, _ := revoke(); status != 500 {
			t.Fatalf("a revocation that was not saved: %d", status)
		}
		if status, _ := newcomer.register("app", ""); status != 500 {
			t.Fatalf("a device that was not saved: %d", status)
		}
	})
	if after, _ := os.ReadFile(devices); !bytes.Equal(before, after) {
		t.Fatal("the devices changed")
	}
	if _, err := os.Stat(devices + ".tmp"); !os.IsNotExist(err) {
		t.Fatal("what was written of the new file still takes room")
	}
	if _, ok := h.srv.store.Device(newcomer.kid); ok {
		t.Fatal("a device is known that is not saved")
	}
	if status, out := revoke(); status != 200 {
		t.Fatalf("revoked with room again: %d %v", status, out)
	}
	if status, _ := h.call("GET", "/v1/devices", node.token, nil); status != 401 {
		t.Fatalf("the revoked device still has its session: %d", status)
	}
}

func TestDocumentsAreSavedWhenTheirOlderRevisionsCannotBeDropped(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir, nil)
	owner, _ := pair(t, h)
	h.call("PUT", "/v1/projects/demo", owner.token, map[string]any{"name": "Demo"})
	board := filepath.Join(dir, "docs", "demo", "board.jsonl")
	// Something in the way of the shorter file.
	if err := os.MkdirAll(filepath.Join(board+".tmp", "x"), 0o700); err != nil {
		t.Fatal(err)
	}
	put := func(base int) {
		t.Helper()
		if status, out := h.call("PUT", "/v1/projects/demo/docs/board", owner.token, map[string]any{"base": base, "body": owner.sealed("demo", "doc:board", "Ym9hcmQ")}); status != 200 || out["rev"].(float64) != float64(base+1) {
			t.Fatalf("put %d: %d %v", base, status, out)
		}
	}
	for i := 0; i < 103; i++ {
		put(i)
	}
	if n := wholeLines(t, board); n != 103 {
		t.Fatalf("%d revisions", n)
	}
	if err := os.RemoveAll(board + ".tmp"); err != nil {
		t.Fatal(err)
	}
	put(103)
	if n := wholeLines(t, board); n != keepRevisions {
		t.Fatalf("%d revisions after the older ones were dropped", n)
	}
	put(104)
	if n := wholeLines(t, board); n != keepRevisions+1 {
		t.Fatalf("%d revisions in the shorter file", n)
	}
}
