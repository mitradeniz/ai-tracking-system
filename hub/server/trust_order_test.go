package server

import (
	"encoding/json"
	"os"
	"reflect"
	"sort"
	"testing"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// Letting in and taking out, by clocks that are not all right. The computers and the phone read the same
// examples (cloud-trust.test.ts, TrustTest.kt) from what the hub kept, and end with the same devices.
func TestWhoIsLeftIsWhatTheComputersSay(t *testing.T) {
	raw, err := os.ReadFile("../../protocol/vectors/trust-order.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Devices map[string]struct {
			Kind   string
			Strong bool
		} `json:"devices"`
		Cases []struct {
			What    string
			Typed   []string
			Trusted []string
			Said    []struct {
				By, Lets, Takes string
				At              int
				Refused         bool
			}
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Cases) < 10 {
		t.Fatalf("only %d cases", len(v.Cases))
	}
	for _, c := range v.Cases {
		h := newHub(t, t.TempDir(), nil)
		all := map[string]*device{}
		body := func(name string) map[string]any {
			d := all[name]
			return map[string]any{"kid": d.kid, "name": name, "kind": v.Devices[name].Kind, "jwk": d.jwk, "strong": v.Devices[name].Strong}
		}
		for name, d := range v.Devices {
			all[name] = h.newDevice()
			in := map[string]any{"name": name, "kind": d.Kind, "strong": d.Strong, "jwk": all[name].jwk, "enc": all[name].encRecord()}
			if name == c.Typed[0] {
				in["setupCode"] = "SETUPCODE123"
			}
			if status, out := h.call("POST", "/v1/devices", "", in); status != 201 && status != 202 {
				t.Fatalf("%s: register %s: %d %v", c.What, name, status, out)
			}
		}
		for i, s := range c.Said {
			by := all[s.By]
			if h.state(by.kid) == Active && by.token == "" {
				by.login()
			}
			typ, path, what := envelope.TypeRevoke, "/v1/devices/revoke", map[string]any(nil)
			if s.Lets != "" {
				typ, path, what = envelope.TypeTrust, "/v1/devices/approve", map[string]any{"device": body(s.Lets)}
			} else {
				what = map[string]any{"kid": all[s.Takes].kid}
			}
			raw, _ := json.Marshal(what)
			at := h.clock.now().Add(time.Duration(s.At) * time.Second)
			env, err := envelope.Sign(by.priv, by.kid, envelope.Payload{Typ: typ, Jti: envelope.RandomID(), Iat: at.UnixMilli(), Exp: at.Add(5 * time.Minute).UnixMilli(), Aud: "*", Body: raw})
			if err != nil {
				t.Fatal(err)
			}
			if status, out := h.call("POST", path, by.token, map[string]any{"envelope": env}); (status == 200) == s.Refused {
				t.Errorf("%s: %d: %d %v", c.What, i, status, out)
			}
		}
		left := []string{}
		for name, d := range all {
			if h.state(d.kid) == Active {
				left = append(left, name)
			}
		}
		sort.Strings(left)
		sort.Strings(c.Trusted)
		if !reflect.DeepEqual(left, c.Trusted) {
			t.Errorf("%s: %v, not %v", c.What, left, c.Trusted)
		}
	}
}
