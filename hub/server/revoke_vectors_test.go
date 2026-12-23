package server

import (
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"sort"
	"testing"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// The desktop app and the phone say before a device is taken out who goes with it. They work it out by the
// same cases (protocol/vectors/revoke.json), so that what the person confirms is what is done here.
func TestWhoGoesWithADeviceIsWhatTheAppsSay(t *testing.T) {
	raw, err := os.ReadFile("../../protocol/vectors/revoke.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Devices map[string]*Device `json:"devices"`
		Cases   []struct {
			What, Kid, By string
			With          []string
			Refused       bool
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Cases) < 8 {
		t.Fatalf("only %d cases", len(v.Cases))
	}
	for _, c := range v.Cases {
		s, err := OpenStore(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		for kid, d := range v.Devices {
			one := *d
			one.Kid = kid
			if err := s.PutDevice(one); err != nil {
				t.Fatal(err)
			}
		}
		taken, _, err := s.Revoke(c.Kid, c.By, envelope.Envelope{}, 1)
		if c.Refused {
			if !errors.Is(err, errLastToChange) && !errors.Is(err, errLastActive) {
				t.Errorf("%s: %v %v", c.What, taken, err)
			}
			continue
		}
		want := append([]string{}, c.With...)
		if v.Devices[c.Kid].State == Active {
			want = append(want, c.Kid)
		}
		sort.Strings(want)
		if err != nil || !reflect.DeepEqual(append([]string{}, taken...), want) {
			t.Errorf("%s: %v %v, not %v", c.What, taken, err, want)
		}
	}
}
