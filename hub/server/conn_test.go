package server

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

// A proxy in front of the hub sends one device's requests over the connection another's came on. What is
// ended for one of them leaves nothing behind for the next.

// line reads the stream until a line begins with that.
func line(t *testing.T, conn net.Conn, r *bufio.Reader, begin string) {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		l, err := r.ReadString('\n')
		if err != nil {
			t.Fatalf("no %q: %v", begin, err)
		}
		if strings.HasPrefix(l, begin) {
			return
		}
	}
}

func TestAStreamAfterOneThatWasEndedStaysOpen(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	// One connection at a time, used again when it can be.
	proxy := &http.Client{Transport: &http.Transport{MaxConnsPerHost: 1}}
	defer proxy.CloseIdleConnections()
	open := func(token string) (*http.Response, *bufio.Reader) {
		req, _ := http.NewRequest("GET", h.http.URL+"/v1/stream", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := proxy.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return res, bufio.NewReader(res.Body)
	}
	first, lines := open(node.token)
	if status, _ := h.call("DELETE", "/v1/auth/session", node.token, nil); status != 200 {
		t.Fatalf("sign out: %d", status)
	}
	for _, err := lines.ReadString('\n'); err == nil; _, err = lines.ReadString('\n') {
	}
	first.Body.Close()
	second, lines := open(owner.token)
	defer second.Body.Close()
	time.Sleep(100 * time.Millisecond)
	h.call("PUT", "/v1/projects/p/docs/board", owner.token, map[string]any{"base": 0, "body": owner.sealed("eA")})
	got := make(chan bool, 1)
	go func() {
		for {
			l, err := lines.ReadString('\n')
			if err != nil {
				got <- false
				return
			}
			if strings.HasPrefix(l, "event: doc") {
				got <- true
				return
			}
		}
	}()
	select {
	case ok := <-got:
		if !ok {
			t.Fatal("the stream ended by itself")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("nothing came")
	}
}

func TestAConnectionServesOnAfterARequestWasEndedOnIt(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	conn, err := net.Dial("tcp", h.http.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	r := bufio.NewReader(conn)
	h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
	big := strings.Repeat("A", 100_000)
	for i := 0; i < 3; i++ {
		events := []any{}
		for j := 0; j < 30; j++ {
			events = append(events, map[string]any{"oid": fmt.Sprint(i, "-", j), "event": owner.sealed(big)})
		}
		if status, out := h.call("POST", "/v1/projects/p/events", owner.token, map[string]any{"events": events}); status != 200 {
			t.Fatalf("events: %d %v", status, out)
		}
	}
	// Its answer is on the way, and longer than what fits between the two, when its session ends.
	fmt.Fprintf(conn, "GET /v1/projects/p/events?after=0 HTTP/1.1\r\nHost: hub\r\nAuthorization: Bearer %s\r\n\r\n", node.token)
	time.Sleep(300 * time.Millisecond)
	if status, _ := h.call("DELETE", "/v1/auth/session", node.token, nil); status != 200 {
		t.Fatalf("sign out: %d", status)
	}
	res, err := http.ReadResponse(r, nil)
	if err != nil {
		t.Fatal(err)
	}
	if n, err := io.Copy(io.Discard, res.Body); err != nil || n < 9_000_000 {
		t.Fatalf("the answer was cut off after %d bytes: %v", n, err)
	}
	fmt.Fprintf(conn, "GET /v1/stream HTTP/1.1\r\nHost: hub\r\nAuthorization: Bearer %s\r\n\r\n", owner.token)
	line(t, conn, r, "event: hello")
	time.Sleep(100 * time.Millisecond)
	h.call("PUT", "/v1/projects/p/docs/board", owner.token, map[string]any{"base": 0, "body": owner.sealed("eA")})
	line(t, conn, r, "event: doc")
}

func TestARequestThatIsCutOffWhileItIsReadClosesItsConnection(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	conn, err := net.Dial("tcp", h.http.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	fmt.Fprintf(conn, "PUT /v1/projects/q HTTP/1.1\r\nHost: hub\r\nAuthorization: Bearer %s\r\nContent-Length: 100\r\n\r\n{", node.token)
	time.Sleep(100 * time.Millisecond)
	begun := time.Now()
	if status, _ := owner.revoke(node.kid); status != 200 {
		t.Fatalf("revoke: %d", status)
	}
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	res, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusUnauthorized || !res.Close || time.Since(begun) > 2*time.Second {
		t.Fatalf("%d, closes: %v, after %s", res.StatusCode, res.Close, time.Since(begun))
	}
}
