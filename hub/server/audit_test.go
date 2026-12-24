package server

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAnAuditLogDoesNotFillTheDisk(t *testing.T) {
	dir := t.TempDir()
	log, err := openAudit(filepath.Join(dir, "audit"))
	if err != nil {
		t.Fatal(err)
	}
	log.max = 2000
	for i := 0; i < 500; i++ {
		if err := log.add(map[string]any{"n": i, "action": "something"}); err != nil {
			t.Fatal(err)
		}
	}
	log.close()
	files, _ := os.ReadDir(dir)
	total := int64(0)
	for _, f := range files {
		info, _ := f.Info()
		total += info.Size()
	}
	if len(files) != 2 || total > 2*2100 {
		t.Fatalf("%d files, %d bytes", len(files), total)
	}
	// The newest are there, also after a restart, and it goes on in the same file.
	if log, err = openAudit(filepath.Join(dir, "audit")); err != nil {
		t.Fatal(err)
	}
	defer log.close()
	if err := log.add(map[string]any{"n": 500}); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(dir, "audit.jsonl"))
	older, _ := os.ReadFile(filepath.Join(dir, "audit.1.jsonl"))
	all := string(older) + string(raw)
	for _, n := range []int{499, 500} {
		if want := fmt.Sprintf(`"n":%d`, n); !strings.Contains(all, want) {
			t.Fatalf("%s is not in the log", want)
		}
	}
}

func TestWhatAnybodyDoesPushesNothingOutOfTheDevicesLog(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.srv.store.openings.max = 500
	for i := 0; i < 30; i++ {
		h.call("POST", "/v1/auth/session", "", map[string]any{"envelope": map[string]any{"kid": owner.kid}})
	}
	for _, e := range h.srv.store.ReadAudit() {
		if e["action"] == "approved a device" && e["device"] == node.kid {
			return
		}
	}
	t.Fatal("the approval is not in the log any more")
}
