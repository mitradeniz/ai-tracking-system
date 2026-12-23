package server

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// oneLine is what a proxy in front of the hub does at worst: every device's requests go over one connection, one
// after the other, for as long as the hub leaves it open.
func oneLine(t *testing.T) *http.Client {
	line := &http.Transport{MaxConnsPerHost: 1}
	t.Cleanup(line.CloseIdleConnections)
	return &http.Client{Transport: line, Timeout: 10 * time.Second}
}

func TestAStreamThatIsEndedBreaksOffNoOther(t *testing.T) {
	ways := map[string]func(owner, node *device) (int, map[string]any){
		"revoked": func(owner, node *device) (int, map[string]any) { return owner.revoke(node.kid) },
		"signed out": func(_, node *device) (int, map[string]any) {
			return node.h.call("DELETE", "/v1/auth/session", node.token, nil)
		},
	}
	for how, end := range ways {
		t.Run(how, func(t *testing.T) {
			h := newHub(t, t.TempDir(), nil)
			owner, node := pair(t, h)
			h.call("PUT", "/v1/projects/p", owner.token, map[string]any{"name": "p"})
			client := oneLine(t)
			gone := node.streamOver(client, "")
			gone.next(t, "hello")
			if !gone.res.Close {
				t.Error("its line may be handed on")
			}
			if status, out := end(owner, node); status != 200 {
				t.Fatalf("%d %v", status, out)
			}
			// At once, and to its end: the device is told, not cut off.
			gone.ended(t)
			// The next device that comes this way stays.
			stays := owner.streamOver(client, "")
			stays.next(t, "hello")
			for rev := 0; rev < 2; rev++ {
				time.Sleep(100 * time.Millisecond)
				if status, out := h.call("PUT", "/v1/projects/p/docs/board", owner.token, map[string]any{"base": rev, "body": owner.sealed("p", "doc:board", "eA")}); status != 200 {
					t.Fatalf("document: %d %v", status, out)
				}
				stays.next(t, "doc")
			}
		})
	}
}

// The same for a request that is being worked on when its device goes. It still gets its answer.
func TestARequestThatIsEndedBreaksOffNoOther(t *testing.T) {
	for when, answering := range map[string]bool{"before its answer": false, "in its answer": true} {
		t.Run(when, func(t *testing.T) {
			h := newHub(t, t.TempDir(), nil)
			owner, node := pair(t, h)
			begun, goOn := make(chan struct{}), make(chan struct{})
			hub := httptest.NewServer(h.srv.authed(func(w http.ResponseWriter, r *http.Request, kid string) {
				if kid == owner.kid {
					select {
					case <-r.Context().Done():
						fail(w, http.StatusInternalServerError, "broken off")
					case <-time.After(200 * time.Millisecond):
						send(w, http.StatusOK, map[string]any{})
					}
					return
				}
				if answering {
					w.WriteHeader(http.StatusOK)
					_ = requestOf(r).rc.Flush()
				}
				close(begun)
				<-goOn
				if answering {
					_, _ = w.Write([]byte("{}"))
				} else {
					send(w, http.StatusOK, map[string]any{})
				}
			}))
			defer hub.Close()
			client := oneLine(t)
			ask := func(d *device) (int, error) {
				req, _ := http.NewRequest("GET", hub.URL, nil)
				req.Header.Set("Authorization", "Bearer "+d.token)
				res, err := client.Do(req)
				if err != nil {
					return 0, err
				}
				defer res.Body.Close()
				_, err = res.Body.Read(make([]byte, 8))
				for err == nil {
					_, err = res.Body.Read(make([]byte, 8))
				}
				return res.StatusCode, nil
			}
			answer := make(chan int, 1)
			go func() {
				status, _ := ask(node)
				answer <- status
			}()
			<-begun
			if status, out := owner.revoke(node.kid); status != 200 {
				t.Fatalf("revoke: %d %v", status, out)
			}
			close(goOn)
			if status := <-answer; status != 200 {
				t.Fatalf("its answer: %d", status)
			}
			if status, err := ask(owner); status != 200 {
				t.Fatalf("the next one on that line: %d %v", status, err)
			}
		})
	}
}
