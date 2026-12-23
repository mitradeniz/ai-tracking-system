package server

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// What somebody who is not signed in can do to the hub: little, and never without end.

func logged(t *testing.T, h *hub) string {
	t.Helper()
	files, _ := filepath.Glob(filepath.Join(h.dir, "audit*.jsonl"))
	var all strings.Builder
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		all.Write(raw)
	}
	return all.String()
}

func TestARefusedSignInWritesOnlyADevicesID(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	before := len(logged(t, h))
	h.call("POST", "/v1/auth/session", "", map[string]any{"envelope": map[string]any{"kid": strings.Repeat("<not an id>", 200)}})
	h.call("POST", "/v1/auth/session", "", map[string]any{"envelope": map[string]any{"kid": owner.kid}})
	text := logged(t, h)
	if strings.Contains(text, "not an id") || len(text)-before > 1000 {
		t.Fatalf("written down: %d characters", len(text)-before)
	}
	if n := strings.Count(text, "sign-in refused"); n != 2 {
		t.Fatalf("refused sign-ins written down: %d", n)
	}
}

func TestOpenRequestsAreSmall(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	for _, path := range []string{"/v1/devices", "/v1/auth/challenge", "/v1/auth/session"} {
		if status, _ := h.call("POST", path, "", map[string]any{"name": strings.Repeat("a", 20<<10)}); status != http.StatusRequestEntityTooLarge {
			t.Fatalf("%s: %d", path, status)
		}
	}
}

func TestAnAddressLeavesRoomForOthersToPair(t *testing.T) {
	c := &clock{t: time.Now()}
	srv, err := New(Config{DataDir: t.TempDir(), HubID: hubID, SetupCode: "SETUPCODE123", OpenLimit: 1000, TrustProxy: true, Logger: log.New(io.Discard, "", 0), Now: c.now})
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	from := ""
	h := &hub{t: t, srv: srv, clock: c, http: httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Header.Set("X-Forwarded-For", from)
		srv.Handler().ServeHTTP(w, r)
	}))}
	defer h.http.Close()
	register := func(ip string) int {
		from = ip
		status, _ := h.newDevice().register("app", "")
		return status
	}
	for i := 0; i < 5; i++ {
		if status := register("192.0.2.1"); status != http.StatusAccepted {
			t.Fatalf("device %d: %d", i+1, status)
		}
	}
	if status := register("192.0.2.1"); status != http.StatusTooManyRequests {
		t.Fatalf("one more from there: %d", status)
	}
	if status := register("192.0.2.2"); status != http.StatusAccepted {
		t.Fatalf("from another address: %d", status)
	}
	// Those nobody approved in time make room again.
	c.add(pairTTL + time.Second)
	if status := register("192.0.2.1"); status != http.StatusAccepted {
		t.Fatalf("later: %d", status)
	}
}

func TestADeviceWithAnOverlongKeyDoesNotRegister(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	d := h.newDevice()
	enc := d.encRecord()
	long := d.jwk
	long.X = strings.Repeat("\n", 1000) + long.X
	if status, _ := h.call("POST", "/v1/devices", "", map[string]any{"name": "x", "kind": "app", "jwk": long, "enc": enc}); status != http.StatusBadRequest {
		t.Fatalf("registered: %d", status)
	}
}

func TestTheSetupCodeMakesOneOwner(t *testing.T) {
	for round := 0; round < 6; round++ {
		h := newHub(t, t.TempDir(), nil)
		var wg sync.WaitGroup
		status := make([]int, 8)
		for i := range status {
			d := h.newDevice()
			wg.Add(1)
			go func() {
				defer wg.Done()
				status[i], _ = d.register("node", "SETUPCODE123")
			}()
		}
		wg.Wait()
		if n := strings.Count(fmt.Sprint(status), "201"); n != 1 {
			t.Fatalf("round %d: %d owners (%v)", round, n, status)
		}
	}
}
