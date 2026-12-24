package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// filled is the largest body there may be of "each", again and again between a head and a tail.
func filled(head, each, tail string, max int) []byte {
	n := (max - len(head) - len(tail)) / len(each)
	return []byte(head + strings.TrimSuffix(strings.Repeat(each, n), ",") + tail)
}

// A request that is refused takes no more than is counted for it either, whatever its list is full of.
func TestARefusedListTakesWhatIsCountedForIt(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, _ := pair(t, h)
	h.project(owner, "p")
	for _, list := range []struct {
		name, path string
		max, most  int
	}{{"events", "/v1/projects/p/events", maxEventsBody, maxEventsBatch}, {"grants", "/v1/projects/p/keys", maxBody, maxGrants}} {
		head := `{"` + list.name + `":[`
		allowed := strings.Repeat("{},", list.most)
		for what, body := range map[string][]byte{
			"0":               filled(head, "0,", "]}", list.max),
			"{}":              filled(head, "{},", "]}", list.max),
			"null":            filled(head, "null,", "]}", list.max),
			"{}, then 0":      filled(head+allowed, "0,", "]}", list.max),
			"one large entry": filled(head+`{"oid":"1","payload":"`, "eHh4", `"}]}`, list.max),
		} {
			status, size, times := owner.takes("POST", list.path, body)
			if status != http.StatusBadRequest || size < list.max-5000 {
				t.Fatalf("%s of %s: %d with %d bytes", list.name, what, status, size)
			}
			if times > counted {
				t.Errorf("%s of %s: %.1f times its %d KB in memory, counted %d times", list.name, what, times, size>>10, copies)
			}
		}
	}
}

// Text that is no UTF-8 grows while it is read: it is refused before.
func TestWhatIsNoUTF8IsRefused(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.project(owner, "p")
	for _, c := range []struct {
		method, path, head, tail string
		max                      int
	}{
		{"POST", "/v1/projects/p/events", `{"events":[{"oid":"`, `"}]}`, maxEventsBody},
		{"POST", "/v1/projects/p/keys", `{"grants":[{"payload":"`, `"}]}`, maxBody},
		{"PUT", "/v1/projects/p/docs/board", `{"base":0,"body":{"v":1,"c":"`, `"}}`, maxDocBody},
		{"PUT", "/v1/projects/p/files/" + fileID(1), `{"n":"AAAAAAAAAAAAAAAA","c":"`, `"}`, maxFileBody},
		{"PUT", "/v1/projects/p", `{"name":"`, `"}`, maxBody},
		{"POST", "/v1/commands", `{"envelope":{"payload":"`, `"}}`, maxBody},
	} {
		status, _, times := owner.takes(c.method, c.path, filled(c.head, "\xff", c.tail, c.max))
		if status != http.StatusBadRequest || times > counted {
			t.Errorf("%s %s: %d, %.1f times its size in memory, counted %d times", c.method, c.path, status, times, copies)
		}
	}
	// Every other text is taken as it was.
	const name = "Müşteri ✓ \u2028 𝄞"
	if status, out := h.call("PUT", "/v1/projects/p", node.token, map[string]any{"name": name}); status != 200 || out["project"].(map[string]any)["name"] != name {
		t.Fatalf("a name: %d %v", status, out)
	}
}

// What was read before is read the same way.
func TestAListIsReadAsItIsWritten(t *testing.T) {
	for _, raw := range []string{
		`{}`, `{"events":null}`, `{"events":[]}`, `{"events":[ ]}`, `{"events":[{}]}`,
		`{"events":[{"oid":"1","event":{"a":[1,{"b":"]},{"}]}}]}`,
		" {\n\"events\" : [\t{ \"oid\" : \"1\" , \"event\" : null } ,\r\n{\"event\":[ 1, 2 ],\"oid\":\"2\"} ] } ",
		`{"events":[{"oid":"\"]","event":"\\"},{"oid":"\u00fc\ud834\udd1e","event":0}],"other":[0,null]}`,
		`{"EVENTS":[{"OID":"1","Event":true,"other":{"oid":"2"}}]}`,
	} {
		var got struct{ Events eventList }
		var want struct{ Events []NewEvent }
		if err := json.Unmarshal([]byte(raw), &want); err != nil {
			t.Fatal(raw, err)
		}
		if err := json.Unmarshal([]byte(raw), &got); err != nil || len(got.Events) != len(want.Events) || (len(want.Events) > 0 && !reflect.DeepEqual([]NewEvent(got.Events), want.Events)) {
			t.Errorf("%s: %v, not %v (%v)", raw, got.Events, want.Events, err)
		}
	}
	for _, raw := range []string{`0`, `"x"`, `{}`, `true`, `[0]`, `[null]`, `[[]]`, `[""]`, `[{},null]`, `[{},0]`, `[{"oid":1}]`, `[{},{"oid":[]}]`,
		`[{"oid":"1"}],"events":[{"oid":"2"}]`, `[],"Events":[{}]`, `[0],"events":[{}]`} {
		var got struct{ Events eventList }
		if err := json.Unmarshal([]byte(`{"events":`+raw+`}`), &got); err == nil {
			t.Errorf("%s was taken: %v", raw, got.Events)
		}
	}
}

// As many as a request may have are saved, and one more is refused as it was; of a list with one wrong entry
// nothing is saved.
func TestAListMayBeAsLongAsItMight(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.project(owner, "p")
	events, grants := []any{}, []any{}
	for i := 0; i <= maxEventsBatch; i++ {
		oid := fmt.Sprint(i)
		events = append(events, map[string]any{"oid": oid, "event": node.sealed("p", "event:"+oid, "eA")})
	}
	for i := 0; i <= maxGrants; i++ {
		grants = append(grants, node.record(envelope.RecordGrant, map[string]any{"project": "p", "key": fmt.Sprint("k", i%keepGrants), "to": owner.kid, "box": node.box()["box"]}))
	}
	for _, list := range []struct {
		name, path, saved string
		entries           []any
	}{{"events", "/v1/projects/p/events", "accepted", events}, {"grants", "/v1/projects/p/keys", "saved", grants}} {
		most := len(list.entries) - 1
		send := func(entries any) (int, map[string]any) {
			return h.call("POST", list.path, node.token, map[string]any{list.name: entries})
		}
		refused := func(what string, entries any, say string) {
			t.Helper()
			if status, out := send(entries); status != http.StatusBadRequest || out["error"] != say {
				t.Errorf("%s: %s: %d %v", list.name, what, status, out)
			}
		}
		number := fmt.Sprintf("send 1 to %d %s", most, list.name)
		refused("one too many", list.entries, number)
		refused("none", []any{}, number)
		refused("null", nil, number)
		refused("no list", map[string]any{}, "not valid JSON")
		for _, wrong := range []any{0, nil, "x", []any{}} {
			refused(fmt.Sprint("the last one is ", wrong), append(append([]any{}, list.entries[:most-1]...), wrong), "not valid JSON")
		}
		if _, out := h.call("GET", "/v1/projects/p/events", owner.token, nil); out["last"] != 0.0 && list.name == "events" {
			t.Errorf("events were saved: %v", out["last"])
		}
		if status, out := send(list.entries[:most]); status != 200 || out[list.saved] != float64(most) {
			t.Errorf("%s: as many as may be: %d %v", list.name, status, out)
		}
	}
	if _, out := h.call("GET", "/v1/projects/p/keys", owner.token, nil); len(out["grants"].([]any)) != keepGrants {
		t.Errorf("%d grants", len(out["grants"].([]any)))
	}
}

// during is a connection that looks at the hub while an answer is written to it.
type during struct {
	nobody
	look func()
}

func (d *during) Write(p []byte) (int, error) {
	d.look()
	return d.nobody.Write(p)
}

// Lists that grow with what the devices gave count while they are sent, as documents and events do.
func TestAnswersWithListsAreCounted(t *testing.T) {
	h := newHub(t, t.TempDir(), nil)
	owner, node := pair(t, h)
	h.project(owner, "p")
	h.call("PUT", "/v1/projects/p/docs/board", owner.token, map[string]any{"base": 0, "body": owner.sealed("p", "doc:board", "eA")})
	h.call("POST", "/v1/projects/p/keys", owner.token, map[string]any{"grants": []any{owner.record(envelope.RecordGrant, map[string]any{"project": "p", "key": "k", "to": owner.kid, "box": owner.box()["box"]})}})
	for path, name := range map[string]string{
		"/v1/devices": "devices", "/v1/projects": "projects", "/v1/projects/p/keys": "grants", "/v1/projects/p/keys?given=1": "given",
		"/v1/projects/p/docs/board/history": "revisions",
	} {
		_, out := h.call("GET", path, owner.token, nil)
		if list, ok := out[name].([]any); !ok || len(list) == 0 || len(out) != 1 {
			t.Fatalf("%s: %v", path, out)
		}
		r, _ := http.NewRequest("GET", "http://hub"+path, nil)
		r.Header.Set("Authorization", "Bearer "+owner.token)
		held := int64(0)
		w := &during{nobody{header: http.Header{}}, func() { held = h.held(owner) }}
		h.http.Config.Handler.ServeHTTP(w, r)
		if w.status != 200 || w.size == 0 || held < int64(copies*(w.size-1)) {
			t.Errorf("%s: %d, %d bytes sent and %d counted", path, w.status, w.size, held)
		}
	}
	if n := h.held(owner) + h.held(node); n != 0 {
		t.Errorf("%d bytes are still counted", n)
	}
}
