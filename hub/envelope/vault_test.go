package envelope

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// What TypeScript signed and closed counts here, and what is wrong is refused for the same reason
// (protocol/vectors/vault.json).
func TestVaultVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "protocol", "vectors", "vault.json"))
	if err != nil {
		t.Fatal(err)
	}
	type record struct {
		Name, Prev, Hash, Vault, Error string
		Chain                          []string
		Last                           map[string]struct {
			N    int64
			Hash string
		}
		Record Envelope
	}
	type item struct {
		Name, Roster, Item, Ver, Text, Error string
		Content                              struct{ Card map[string]any }
	}
	var v struct {
		Now     int64
		Vault   string
		Rosters struct{ Valid, Invalid []record }
		Changes struct{ Valid, Invalid []record }
		Joins   struct{ Valid, Invalid []record }
		Items   struct{ Valid, Invalid []item }
		Keys    struct{ Service struct{ Kid string } }

		Envelopes struct {
			Valid, Invalid []struct {
				Name, Aud, Error string
				Types            []string
				JWK              JWK
				Envelope         Envelope
			}
		}
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Rosters.Invalid) < 80 || len(v.Changes.Invalid) < 30 || len(v.Items.Invalid) < 20 || len(v.Joins.Invalid) < 9 || len(v.Envelopes.Invalid) < 10 {
		t.Fatal("examples are missing")
	}
	now := time.UnixMilli(v.Now)
	refused := func(name string, err error, want string) {
		t.Helper()
		if err == nil || err.Error() != want {
			t.Errorf("%s: got %v, want %q", name, err, want)
		}
	}
	rosters := map[string]*VaultRoster{}
	for _, c := range v.Rosters.Valid {
		r, err := ReadRoster(c.Record, rosters[c.Prev], now)
		if err != nil {
			t.Fatalf("roster %s: %v", c.Name, err)
		}
		if r.Hash != c.Hash || r.Vault != c.Vault || r.Vault != v.Vault {
			t.Errorf("roster %s: %s of %s", c.Name, r.Hash, r.Vault)
		}
		rosters[c.Name] = r
	}
	for _, c := range v.Rosters.Invalid {
		_, err := ReadRoster(c.Record, rosters[c.Prev], now)
		refused("roster "+c.Name, err, c.Error)
	}
	change := func(c record) (*VaultChange, error) {
		var chain []*VaultRoster
		for _, name := range c.Chain {
			chain = append(chain, rosters[name])
		}
		return ReadChange(c.Record, chain, func(kid string) (int64, string) { return c.Last[kid].N, c.Last[kid].Hash }, now)
	}
	for _, c := range v.Changes.Valid {
		if got, err := change(c); err != nil || got.Hash != c.Hash {
			t.Errorf("change %s: %v %v", c.Name, got, err)
		}
	}
	for _, c := range v.Changes.Invalid {
		_, err := change(c)
		refused("change "+c.Name, err, c.Error)
	}
	for _, c := range v.Items.Valid {
		cards, err := ReadItem(c.Text, c.Ver, c.Item, rosters[c.Roster])
		if err != nil || (c.Content.Card != nil) != (len(cards) == 1 && cards[0] == v.Keys.Service.Kid) {
			t.Errorf("item %s: %v %v", c.Name, cards, err)
		}
	}
	for _, c := range v.Items.Invalid {
		_, err := ReadItem(c.Text, c.Ver, c.Item, rosters[c.Roster])
		refused("item "+c.Name, err, c.Error)
	}
	for _, c := range v.Joins.Valid {
		if _, err := ReadJoin(c.Record, now); err != nil {
			t.Errorf("join %s: %v", c.Name, err)
		}
	}
	for _, c := range v.Joins.Invalid {
		_, err := ReadJoin(c.Record, now)
		refused("join "+c.Name, err, c.Error)
	}
	for _, c := range v.Envelopes.Valid {
		if _, err := Verify(c.Envelope, func(string) (JWK, bool) { return c.JWK, true }, Options{Aud: c.Aud, Types: c.Types, Now: now}); err != nil {
			t.Errorf("envelope %s: %v", c.Name, err)
		}
	}
	for _, c := range v.Envelopes.Invalid {
		_, err := Verify(c.Envelope, func(string) (JWK, bool) { return c.JWK, true }, Options{Aud: c.Aud, Types: c.Types, Now: now})
		refused("envelope "+c.Name, err, c.Error)
	}
}
