package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// Vaults (docs/cloud/vault.md): a place of their own, as they belong to no project, are written by phones and must not
// keep what was replaced. The hub has the rosters (who is in), the changes (what happened) and the items that count, each
// closed. It checks who signed what and that one follows the other; it can open none of it, and no member relies on it
// having looked.
//
// On the disk, for each vault: rosters.jsonl and changes.jsonl, which only grow, and a file for each item's text, which
// is deleted when a change replaces it, before that change is answered.

const (
	maxRosterBatch = 200
	maxVaultBody   = 8 << 20 // 200 items of 32 KB, and what is around them
	vaultPage      = 2 << 20 // of rosters or changes at once
	joinTTL        = 10 * time.Minute
	kitTTL         = 15 * time.Minute
	maxJoins       = 20
	maxJoinBytes   = 32 << 10
	maxRemoved     = 100 // vaults that were removed, noted so that no phone brings one back unasked
)

type vaultQuota struct {
	vaults, vaultsOf int   // in all, and made by one phone
	items            int   // of a vault
	itemBytes        int64 // of a vault
	rosters, changes int   // of a vault
	recordBytes      int64 // of a vault: its rosters and changes
	allRecordBytes   int64 // of all vaults together: what is noted of each of them is in memory
}

var defaultVaultQuota = vaultQuota{vaults: 20, vaultsOf: 3, items: 1_000, itemBytes: 32 << 20, rosters: 500, changes: 20_000, recordBytes: 16 << 20, allRecordBytes: 32 << 20}

type savedRoster struct {
	At int64 `json:"at"`
	// The phone that brought it: whose vault it is, when it is the first.
	From string `json:"from"`
	// Those that came together are written at once: how many were there before the first of them.
	Had    int               `json:"had"`
	Record envelope.Envelope `json:"record"`
}

// savedItem is the text of an item that a change brought: enough to know what is there without reading it.
type savedItem struct {
	Item string `json:"item"`
	Ver  string `json:"ver"`
	Size int64  `json:"size"`
	// The services that have a card in it: only they may read it, besides the phones.
	Cards []string `json:"cards,omitempty"`
}

type savedChange struct {
	Seq    int64             `json:"seq"`
	At     int64             `json:"at"`
	By     string            `json:"by"`
	N      int64             `json:"n"`
	Hash   string            `json:"hash"`
	New    []savedItem       `json:"new,omitempty"`
	Over   []string          `json:"over,omitempty"`
	Record envelope.Envelope `json:"record"`
}

type lastChange struct {
	n    int64
	hash string
}

type vault struct {
	id   string
	from string // the phone that made it
	// Members of the newest roster by the ids of the devices they come with: a phone has two.
	who map[string]string

	rosters    []*envelope.VaultRoster
	rosterFile *lineFile
	rosterAt   []span

	changeFile *lineFile
	changeAt   []span
	bySeq      map[string]int64 // each change's number, by its hash
	last       map[string]lastChange

	items    map[string]savedItem // that count, by the hash of the text
	size     int64
	replaced map[string]struct{}

	// When somebody read it with the kit last, and who may until when.
	kitAt   int64
	readers map[string]time.Time
}

func (v *vault) newest() *envelope.VaultRoster { return v.rosters[len(v.rosters)-1] }

func (v *vault) take(r *envelope.VaultRoster, at span) {
	v.rosters, v.rosterAt = append(v.rosters, r), append(v.rosterAt, at)
	v.who = membersOf(r)
}

func membersOf(r *envelope.VaultRoster) map[string]string {
	who := map[string]string{}
	for _, m := range r.Members {
		if m.Role == envelope.RoleKit {
			continue // it is no device
		}
		who[m.Kid] = m.Kid
		if m.Role == envelope.RolePhone {
			if day, err := envelope.DeviceID(m.Day); err == nil {
				who[day] = m.Kid
			}
		}
	}
	return who
}

func (v *vault) apply(c savedChange, at span) {
	v.changeAt = append(v.changeAt, at)
	v.bySeq[c.Hash] = c.Seq
	v.last[c.By] = lastChange{c.N, c.Hash}
	for _, ver := range c.Over {
		if i, there := v.items[ver]; there {
			v.size -= i.Size
			delete(v.items, ver)
		}
		v.replaced[ver] = struct{}{}
	}
	for _, i := range c.New {
		if _, out := v.replaced[i.Ver]; !out {
			v.items[i.Ver] = i
			v.size += i.Size
		}
	}
}

type removedVault struct {
	Vault    string            `json:"vault"`
	At       int64             `json:"at"`
	Envelope envelope.Envelope `json:"envelope"`
}

// vaultStore is the hub's vaults. Its lock is held while something is written; of the store's other locks only the
// devices' one is taken inside it.
type vaultStore struct {
	dir     string
	max     vaultQuota
	all     map[string]*vault
	removed []removedVault
}

var (
	errVaultGone  = errors.New("this vault was removed")
	errVaultItems = errors.New("malformed")
)

// vaultConflict: what somebody brings does not follow what is here. It says what is.
type vaultConflict struct {
	why    string
	roster *envelope.VaultRoster
	kid    string
	last   int64
}

func (c *vaultConflict) Error() string { return c.why }

func (s *vaultStore) path(id string, name ...string) string {
	return filepath.Join(append([]string{s.dir, id}, name...)...)
}

// openVaults reads what is there. What a crash left behind goes: a vault without a roster, and texts that do not count.
func openVaults(dir string) (*vaultStore, error) {
	s := &vaultStore{dir: dir, max: defaultVaultQuota, all: map[string]*vault{}}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	if err := readJSON(filepath.Join(dir, "removed.json"), &s.removed); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if !e.IsDir() || !envelope.IsVaultID(e.Name()) {
			continue
		}
		if s.wasRemoved(e.Name()) != nil {
			if err := os.RemoveAll(s.path(e.Name())); err != nil {
				return nil, err
			}
			continue
		}
		v, err := s.load(e.Name())
		if err != nil {
			return nil, fmt.Errorf("vault %s: %w", e.Name(), err)
		}
		if v != nil {
			s.all[v.id] = v
		}
	}
	return s, nil
}

func (s *vaultStore) load(id string) (*vault, error) {
	v := &vault{id: id, bySeq: map[string]int64{}, last: map[string]lastChange{}, items: map[string]savedItem{}, replaced: map[string]struct{}{}, readers: map[string]time.Time{}}
	var err error
	v.rosterFile, err = readLines(s.path(id, "rosters.jsonl"), func(at span, line []byte) error {
		var r savedRoster
		if err := json.Unmarshal(line, &r); err != nil {
			return err
		}
		var prev *envelope.VaultRoster
		if len(v.rosters) > 0 {
			prev = v.newest()
		} else {
			v.from = r.From
		}
		next, err := envelope.ReadRoster(r.Record, prev, time.UnixMilli(r.At))
		if err != nil {
			return err
		}
		if next.Vault != id {
			return errors.New("a roster of another vault")
		}
		v.take(next, at)
		return nil
	}, func(line []byte) bool {
		// Written with the broken one: whatever came after that was saved begins behind it.
		var r savedRoster
		return json.Unmarshal(line, &r) != nil || r.Had <= len(v.rosters)
	})
	if err != nil {
		return nil, err
	}
	if len(v.rosters) == 0 {
		v.rosterFile.close()
		return nil, os.RemoveAll(s.path(id))
	}
	v.changeFile, err = readLines(s.path(id, "changes.jsonl"), func(at span, line []byte) error {
		var c savedChange
		if err := json.Unmarshal(line, &c); err != nil {
			return err
		}
		if c.Seq != int64(len(v.changeAt))+1 {
			return fmt.Errorf("change %d out of order", c.Seq)
		}
		v.apply(c, at)
		return nil
	}, nil)
	if err != nil {
		return nil, err
	}
	var read struct {
		At int64 `json:"at"`
	}
	if err := readJSON(s.path(id, "kit.json"), &read); err != nil {
		return nil, err
	}
	v.kitAt = read.At
	if err := os.MkdirAll(s.path(id, "items"), 0o700); err != nil {
		return nil, err
	}
	texts, err := os.ReadDir(s.path(id, "items"))
	if err != nil {
		return nil, err
	}
	for _, f := range texts {
		if _, counts := v.items[f.Name()]; !counts {
			if err := os.Remove(s.path(id, "items", f.Name())); err != nil {
				return nil, err
			}
		}
	}
	return v, nil
}

func (s *vaultStore) close() {
	for _, v := range s.all {
		v.rosterFile.close()
		v.changeFile.close()
	}
}

func (s *vaultStore) wasRemoved(id string) *removedVault {
	for i := range s.removed {
		if s.removed[i].Vault == id {
			return &s.removed[i]
		}
	}
	return nil
}

// --- who may ---------------------------------------------------------------------------------

// vaultMember tells which member of the newest roster a device comes for. The roster and the list of devices must both let it
// in: a phone counts while both its keys are in, the strong one as strong, so that taking out either ends it here; a
// service only as the kind that it is. The caller holds vaultsMu.
func (s *Store) vaultMember(r *envelope.VaultRoster, kid string) *envelope.VaultMember {
	m := r.Member(membersOf(r)[kid])
	if m == nil {
		return nil
	}
	in := func(kid, kind string, strong bool) bool {
		d, ok := s.Device(kid)
		return ok && d.State == Active && d.Kind == kind && (!strong || d.Strong)
	}
	if m.Role == envelope.RoleService {
		if !in(m.Kid, "vault", false) {
			return nil
		}
		return m
	}
	day, err := envelope.DeviceID(m.Day)
	if err != nil || !in(m.Kid, "app", true) || !in(day, "app", false) {
		return nil
	}
	return m
}

// openVault finds a vault for a device that is a member of it. For anybody else there is none. The caller holds vaultsMu.
func (s *Store) openVault(id, kid string) (*vault, *envelope.VaultMember, error) {
	if s.vaults.wasRemoved(id) != nil {
		return nil, nil, errVaultGone
	}
	v := s.vaults.all[id]
	if v == nil {
		return nil, nil, errNotFound
	}
	if m := s.vaultMember(v.newest(), kid); m != nil {
		return v, m, nil
	}
	return nil, nil, errNotFound
}

// readVault is openVault, also for a phone that showed the kit a moment ago. "phone": it may read what a phone may.
func (s *Store) readVault(id, kid string, now time.Time) (v *vault, phone bool, err error) {
	v, m, err := s.openVault(id, kid)
	if err == nil {
		return v, m.Role == envelope.RolePhone, nil
	}
	if v = s.vaults.all[id]; v != nil && now.Before(v.readers[kid]) && s.active(kid) {
		return v, true, nil
	}
	return nil, false, err
}

// --- rosters -----------------------------------------------------------------------------------

// VaultNews is what the members are told of a vault: its newest roster and its last change.
type VaultNews struct {
	Vault  string `json:"vault"`
	Roster int64  `json:"roster"`
	Seq    int64  `json:"seq"`
	// Kit: somebody reads it with the recovery kit.
	Kit bool     `json:"kit,omitempty"`
	to  []string // the devices to tell
}

func (v *vault) news() *VaultNews {
	n := &VaultNews{Vault: v.id, Roster: v.newest().N, Seq: int64(len(v.changeAt))}
	for kid := range v.who {
		n.to = append(n.to, kid)
	}
	return n
}

// Vaults lists those a device is a member of.
func (s *Store) Vaults(kid string) []VaultNews {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	out := []VaultNews{}
	for _, v := range s.vaults.all {
		if s.vaultMember(v.newest(), kid) != nil {
			out = append(out, *v.news())
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Vault < out[j].Vault })
	return out
}

// AddRosters takes rosters that follow each other, all of them or none; those that are here already are passed over. "id" is ""
// for a vault that begins with the first of them. They count by their signatures. Whoever brings them has to be a phone of
// the vault as it is, or as it will be: after a backup was put back, a phone that came later is not in yet.
func (s *Store) AddRosters(id string, records []envelope.Envelope, kid string, now time.Time) (*VaultNews, bool, error) {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	if id == "" {
		first, err := envelope.ReadRoster(records[0], nil, now)
		if err != nil {
			return nil, false, err
		}
		id = first.Vault
	}
	if s.vaults.wasRemoved(id) != nil {
		return nil, false, errVaultGone
	}
	v := s.vaults.all[id]
	var chain []*envelope.VaultRoster
	var from string
	if v != nil {
		chain, from = slices.Clone(v.rosters), v.from
	}
	had := len(chain)
	var fresh []envelope.Envelope
	for _, e := range records {
		hash := envelope.VaultHash(e.Payload)
		if slices.ContainsFunc(chain, func(r *envelope.VaultRoster) bool { return r.Hash == hash }) {
			continue
		}
		var prev *envelope.VaultRoster
		if len(chain) > 0 {
			prev = chain[len(chain)-1]
		}
		next, err := envelope.ReadRoster(e, prev, now)
		if errors.Is(err, envelope.ErrVaultOrder) && prev != nil {
			return nil, false, &vaultConflict{why: "order", roster: prev}
		}
		if err != nil {
			return nil, false, err
		}
		if next.Vault != id {
			return nil, false, envelope.ErrVaultOrder
		}
		// Whoever takes a phone out has to have seen all it did that is here: else changes that were taken would not
		// count any more, after what they replaced is gone.
		if v != nil {
			for _, g := range next.Gone {
				if n := v.last[g.Kid].n; n > g.Last {
					return nil, false, &vaultConflict{why: "late", roster: prev, kid: g.Kid, last: n}
				}
			}
		}
		chain, fresh = append(chain, next), append(fresh, e)
	}
	last := chain[len(chain)-1]
	by := s.vaultMember(last, kid)
	if by == nil && had > 0 {
		by = s.vaultMember(chain[had-1], kid)
	}
	if by == nil || by.Role != envelope.RolePhone {
		if v == nil {
			return nil, false, envelope.ErrVaultSigner
		}
		return nil, false, errNotFound
	}
	if len(chain) == had {
		return v.news(), false, nil
	}
	if v == nil {
		from = by.Kid
	}
	var lines []byte
	var at []span
	for _, e := range fresh {
		raw, err := json.Marshal(savedRoster{At: now.UnixMilli(), From: from, Had: had, Record: e})
		if err != nil {
			return nil, false, err
		}
		at = append(at, span{int64(len(lines)), int64(len(raw))})
		lines = append(append(lines, raw...), '\n')
	}
	if len(chain) > s.vaults.max.rosters || !s.vaults.fits(v, int64(len(lines))) {
		return nil, false, ErrFull
	}
	if v == nil {
		mine := 0
		for _, o := range s.vaults.all {
			if o.from == by.Kid {
				mine++
			}
		}
		if len(s.vaults.all) >= s.vaults.max.vaults || mine >= s.vaults.max.vaultsOf {
			return nil, false, ErrFull
		}
		var err error
		if v, err = s.vaults.make(id, from); err != nil {
			return nil, false, err
		}
	}
	off, err := v.rosterFile.addLines(lines)
	if err != nil {
		if had == 0 {
			v.rosterFile.close()
			v.changeFile.close()
			_ = os.RemoveAll(s.vaults.path(id))
		}
		return nil, false, err
	}
	before := v.who
	for i, r := range chain[had:] {
		v.take(r, span{off + at[i].off, at[i].n})
	}
	// Reading with a kit ends with that kit: a new one is made because somebody else may have the old one.
	if had > 0 {
		for _, m := range chain[had-1].Members {
			if m.Role == envelope.RoleKit && v.newest().Member(m.Kid) == nil {
				clear(v.readers)
			}
		}
	}
	s.vaults.all[id] = v
	news := v.news()
	for kid := range before { // also who was taken out: there it finds nothing any more
		if _, still := v.who[kid]; !still {
			news.to = append(news.to, kid)
		}
	}
	return news, had == 0, nil
}

// fits tells whether there is room for more records, of one vault (nil: a new one) and of all.
func (s *vaultStore) fits(v *vault, more int64) bool {
	one, all := more, more
	if v != nil {
		one += v.rosterFile.end + v.changeFile.end
	}
	for _, o := range s.all {
		all += o.rosterFile.end + o.changeFile.end
	}
	return one <= s.max.recordBytes && all <= s.max.allRecordBytes
}

// make opens the files of a new vault. What stands there is what is left of one that could not be made.
func (s *vaultStore) make(id, from string) (*vault, error) {
	if err := os.RemoveAll(s.path(id)); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(s.path(id, "items"), 0o700); err != nil {
		return nil, err
	}
	v := &vault{id: id, from: from, bySeq: map[string]int64{}, last: map[string]lastChange{}, items: map[string]savedItem{}, replaced: map[string]struct{}{}, readers: map[string]time.Time{}}
	nothing := func(span, []byte) error { return errors.New("not empty") }
	var err error
	if v.rosterFile, err = readLines(s.path(id, "rosters.jsonl"), nothing, nil); err != nil {
		return nil, err
	}
	if v.changeFile, err = readLines(s.path(id, "changes.jsonl"), nothing, nil); err != nil {
		v.rosterFile.close()
		return nil, err
	}
	return v, nil
}

// pageOf gives the records from line "after" on, as many as fit; "last" is how many there are.
func pageOf[T any](f *lineFile, at []span, after int64) (out []T, last int64, err error) {
	out, last = []T{}, int64(len(at))
	size := int64(0)
	for i := min(max(after, 0), last); i < last && (size == 0 || size+at[i].n <= vaultPage); i++ {
		raw, err := f.read(at[i])
		if err != nil {
			return nil, 0, err
		}
		var one T
		if err := json.Unmarshal(raw, &one); err != nil {
			return nil, 0, err
		}
		out = append(out, one)
		size += at[i].n
	}
	return out, last, nil
}

// VaultRosters gives the rosters after the one with this number, and when the vault was last read with the kit (0: never).
func (s *Store) VaultRosters(id, kid string, after int64, now time.Time) ([]envelope.Envelope, int64, int64, error) {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	v, _, err := s.readVault(id, kid, now)
	if err != nil {
		return nil, 0, 0, err
	}
	lines, _, err := pageOf[savedRoster](v.rosterFile, v.rosterAt, int64(v.after(after)))
	if err != nil {
		return nil, 0, 0, err
	}
	out := make([]envelope.Envelope, len(lines))
	for i, l := range lines {
		out[i] = l.Record
	}
	return out, v.newest().N, v.kitAt, nil
}

// after finds the first roster with a larger number: they grow, but one that joins two may pass over some.
func (v *vault) after(n int64) int {
	return sort.Search(len(v.rosters), func(i int) bool { return v.rosters[i].N > n })
}

// --- changes and items -------------------------------------------------------------------------

// VaultRecord is a change as it is given out: numbered in the order it came.
type VaultRecord struct {
	Seq    int64             `json:"seq"`
	Record envelope.Envelope `json:"record"`
}

// VaultText is the text of an item, under its hash.
type VaultText struct {
	Ver  string `json:"ver"`
	Text string `json:"text"`
}

func (s *Store) VaultChanges(id, kid string, after int64, now time.Time) ([]VaultRecord, int64, error) {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	v, _, err := s.readVault(id, kid, now)
	if err != nil {
		return nil, 0, err
	}
	return pageOf[VaultRecord](v.changeFile, v.changeAt, after)
}

// VaultItem gives the text of an item that counts. A service gets only one with a card for it; that there is another, it is not told.
func (s *Store) VaultItem(id, kid, ver string, now time.Time) (string, error) {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	v, phone, err := s.readVault(id, kid, now)
	if err != nil {
		return "", err
	}
	i, there := v.items[ver]
	if !there || (!phone && !slices.Contains(i.Cards, kid)) {
		return "", errNotFound
	}
	raw, err := os.ReadFile(s.vaults.path(id, "items", ver))
	if errors.Is(err, os.ErrNotExist) {
		return "", errNotFound
	}
	return string(raw), err
}

// AddChange takes a change with the texts it brings, all or nothing. The phone that signed it brings it, by the newest roster.
// "again": any phone brings one that was taken before, after a backup of the hub was put back or the hub was lost. Then its
// roster may be an older one, and a text that was replaced since may be missing.
func (s *Store) AddChange(id, kid string, e envelope.Envelope, texts []VaultText, again bool, now time.Time) (*VaultNews, int64, error) {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	v, m, err := s.openVault(id, kid)
	if err != nil {
		return nil, 0, err
	}
	if m.Role != envelope.RolePhone || (!again && e.Kid != m.Kid) {
		return nil, 0, envelope.ErrVaultSigner
	}
	if seq, there := v.bySeq[envelope.VaultHash(e.Payload)]; there {
		return nil, seq, nil
	}
	last := func(kid string) (int64, string) { return v.last[kid].n, v.last[kid].hash }
	c, err := envelope.ReadChange(e, v.rosters, last, now)
	if errors.Is(err, envelope.ErrVaultOrder) || errors.Is(err, envelope.ErrVaultRoster) {
		return nil, 0, &vaultConflict{why: err.Error(), roster: v.newest(), kid: e.Kid, last: v.last[e.Kid].n}
	}
	if err != nil {
		return nil, 0, err
	}
	// Somebody came or went since it was signed: it is not closed for those who are in now.
	if !again && c.Roster != v.newest().Hash {
		return nil, 0, &vaultConflict{why: "roster", roster: v.newest(), kid: e.Kid, last: v.last[e.Kid].n}
	}
	roster := v.rosters[slices.IndexFunc(v.rosters, func(r *envelope.VaultRoster) bool { return r.Hash == c.Roster })]
	brought := map[string]string{}
	for _, t := range texts {
		if _, twice := brought[t.Ver]; twice {
			return nil, 0, errVaultItems
		}
		brought[t.Ver] = t.Text
	}
	saved := savedChange{Seq: int64(len(v.changeAt)) + 1, At: now.UnixMilli(), By: e.Kid, N: c.N, Hash: c.Hash, Record: e}
	size, items := v.size, map[string]int{}
	for _, i := range v.items {
		items[i.Item]++
	}
	var gone []string
	for _, i := range c.Items {
		for _, over := range i.Over {
			old, there := v.items[over]
			if there && old.Item != i.Item {
				return nil, 0, envelope.ErrVaultItem
			}
			if there {
				gone = append(gone, over)
				size -= old.Size
				if items[old.Item]--; items[old.Item] == 0 {
					delete(items, old.Item)
				}
			}
			saved.Over = append(saved.Over, over)
		}
		if i.Gone {
			continue
		}
		_, out := v.replaced[i.Ver]
		if _, there := v.items[i.Ver]; there || (out && !again) {
			return nil, 0, envelope.ErrVaultItem // a text is used once
		}
		text, there := brought[i.Ver]
		if !there {
			if !again {
				return nil, 0, errVaultItems
			}
			continue
		}
		delete(brought, i.Ver)
		cards, err := envelope.ReadItem(text, i.Ver, i.Item, roster)
		if err != nil {
			return nil, 0, err
		}
		if out {
			continue
		}
		saved.New = append(saved.New, savedItem{Item: i.Item, Ver: i.Ver, Size: int64(len(text)), Cards: cards})
		size += int64(len(text))
		items[i.Item]++
	}
	if len(brought) > 0 {
		return nil, 0, errVaultItems
	}
	line, err := json.Marshal(saved)
	if err != nil {
		return nil, 0, err
	}
	// What makes the vault smaller always has room but for its own line.
	if len(v.changeAt) >= s.vaults.max.changes || !s.vaults.fits(v, int64(len(line))) || (size > v.size && size > s.vaults.max.itemBytes) || (len(saved.New) > 0 && len(items) > s.vaults.max.items) {
		return nil, 0, ErrFull
	}
	// First the texts, then the change that makes them count, then what it replaced goes. A crash in between leaves texts
	// that do not count, and they go when the hub starts.
	drop := func(vers []string) (err error) {
		for _, ver := range vers {
			if e := os.Remove(s.vaults.path(id, "items", ver)); e != nil && !errors.Is(e, os.ErrNotExist) {
				err = errors.Join(err, e)
			}
		}
		return errors.Join(err, syncDir(s.vaults.path(id, "items")))
	}
	var written []string
	for _, i := range saved.New {
		written = append(written, i.Ver)
		text := texts[slices.IndexFunc(texts, func(t VaultText) bool { return t.Ver == i.Ver })].Text
		if err := writeWhole(s.vaults.path(id, "items", i.Ver), []byte(text)); err != nil {
			_ = drop(written)
			return nil, 0, err
		}
	}
	if len(written) > 0 {
		if err := syncDir(s.vaults.path(id, "items")); err != nil {
			_ = drop(written)
			return nil, 0, err
		}
	}
	at, err := v.changeFile.addRaw(line)
	if err != nil {
		_ = drop(written)
		return nil, 0, err
	}
	v.apply(saved, at)
	if len(gone) > 0 {
		if err := drop(gone); err != nil {
			return v.news(), saved.Seq, &leftBehind{err}
		}
	}
	return v.news(), saved.Seq, nil
}

// leftBehind: the change is taken, but what it replaced could not be deleted. The next start of the hub tries again.
type leftBehind struct{ err error }

func (l *leftBehind) Error() string { return l.err.Error() }

// writeWhole writes a file that is on the disk when this returns.
func writeWhole(path string, raw []byte) error {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(raw)
	if err == nil {
		err = syncFile(f)
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	return err
}

// syncDir makes sure that the names in a folder are on the disk: what was deleted does not come back when the power goes.
func syncDir(path string) error {
	d, err := os.Open(path)
	if err != nil {
		return err
	}
	defer func() { _ = d.Close() }()
	return syncFile(d)
}

// --- the kit, and the end ----------------------------------------------------------------------

// ReadWithKit lets a device read a vault for a while, by the word of its recovery kit. "check" looks at the kit's signature.
func (s *Store) ReadWithKit(id, kid string, check func(envelope.KeyOf) error, now time.Time) (*VaultNews, time.Time, error) {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	if s.vaults.wasRemoved(id) != nil {
		return nil, time.Time{}, errVaultGone
	}
	v := s.vaults.all[id]
	d, ok := s.Device(kid)
	if v == nil || !ok || d.State != Active || d.Kind != "app" {
		return nil, time.Time{}, errNotFound
	}
	if err := check(func(kid string) (envelope.JWK, bool) {
		m := v.newest().Member(kid)
		if m == nil || m.Role != envelope.RoleKit {
			return envelope.JWK{}, false
		}
		return m.JWK, true
	}); err != nil {
		return nil, time.Time{}, err
	}
	// The other phones hear of it, also later: that is how a kit shows that somebody found.
	if err := writeJSON(s.vaults.path(id, "kit.json"), map[string]any{"at": now.UnixMilli(), "by": kid}); err != nil {
		return nil, time.Time{}, err
	}
	v.kitAt = now.UnixMilli()
	for k, until := range v.readers {
		if now.After(until) {
			delete(v.readers, k)
		}
	}
	until := now.Add(kitTTL)
	v.readers[kid] = until
	news := v.news()
	news.Kit = true
	return news, until, nil
}

// RemoveVault deletes a vault with all that is in it, by the word of a phone's strong key ("check").
func (s *Store) RemoveVault(id, kid string, e envelope.Envelope, check func(envelope.KeyOf) error, now time.Time) (*VaultNews, error) {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	v, m, err := s.openVault(id, kid)
	if err != nil {
		return nil, err
	}
	if m.Role != envelope.RolePhone || e.Kid != m.Kid {
		return nil, envelope.ErrVaultSigner
	}
	if err := check(func(kid string) (envelope.JWK, bool) { return m.JWK, kid == m.Kid }); err != nil {
		return nil, err
	}
	removed := append(slices.Clone(s.vaults.removed), removedVault{Vault: id, At: now.UnixMilli(), Envelope: e})
	removed = removed[max(0, len(removed)-maxRemoved):]
	if err := writeJSON(filepath.Join(s.vaults.dir, "removed.json"), removed); err != nil {
		return nil, err
	}
	s.vaults.removed = removed
	delete(s.vaults.all, id)
	v.rosterFile.close()
	v.changeFile.close()
	if err := errors.Join(os.RemoveAll(s.vaults.path(id)), syncDir(s.vaults.dir)); err != nil {
		return v.news(), &leftBehind{err}
	}
	return v.news(), nil
}

// VaultRemoval is what a phone signed to remove a vault.
func (s *Store) VaultRemoval(id string) *envelope.Envelope {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	if r := s.vaults.wasRemoved(id); r != nil {
		return &r.Envelope
	}
	return nil
}

// InSomeVault tells whether a device is a phone of any vault.
func (s *Store) InSomeVault(kid string) bool {
	s.vaultsMu.Lock()
	defer s.vaultsMu.Unlock()
	for _, v := range s.vaults.all {
		if m := s.vaultMember(v.newest(), kid); m != nil && m.Role == envelope.RolePhone {
			return true
		}
	}
	return false
}
