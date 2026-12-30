package server

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"sync"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// The hub keeps its data in plain files under one folder: what it saved is there after a crash or
// a restart, and a backup is a copy of the folder. Events and document revisions are appended (one
// JSON object per line) and read from there: in memory is only where each one is. The oldest go when
// there are too many (quota.go). Devices and projects are small files written whole and renamed into
// place. Folders are 0700 and files 0600.

var (
	projectPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	docPattern     = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
)

// Device states.
const (
	Pending = "pending"
	Active  = "active"
	Revoked = "revoked"
)

// Device is a computer (node), the phone or desktop app, a browser, or a vault's service on a Mac, known by its public key.
type Device struct {
	Kid  string       `json:"kid"`
	Name string       `json:"name"`
	Kind string       `json:"kind"`
	JWK  envelope.JWK `json:"jwk"`
	// Enc is its encryption key, signed with its own key: others encrypt to it after checking that.
	Enc *envelope.Envelope `json:"enc,omitempty"`
	// Strong: its key asks for the person (Face ID, fingerprint) every time it signs.
	Strong    bool   `json:"strong,omitempty"`
	State     string `json:"state"`
	Owner     bool   `json:"owner,omitempty"`
	CreatedAt int64  `json:"createdAt"`
	// While pending: until when it may be approved. The code it shows is made from its own key, by
	// the device itself: the hub neither makes it nor sends it.
	PairUntil int64 `json:"pairUntil,omitempty"`
	// Who approved it and the envelope they signed: anyone can check it again.
	ApprovedAt int64              `json:"approvedAt,omitempty"`
	ApprovedBy string             `json:"approvedBy,omitempty"`
	Approval   *envelope.Envelope `json:"approval,omitempty"`
	RevokedAt  int64              `json:"revokedAt,omitempty"`
	Revocation *envelope.Envelope `json:"revocation,omitempty"`
}

// Project on the hub: its id is the plan's project.id.
type Project struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"createdAt"`
	CreatedBy string `json:"createdBy"`
}

// EventRecord is an event as the hub keeps it: numbered in the order it arrived.
type EventRecord struct {
	Seq    int64           `json:"seq"`
	At     int64           `json:"at"`
	Origin string          `json:"origin"`
	Oid    string          `json:"oid"`
	Event  json.RawMessage `json:"event"`
}

// DocRev is one revision of a document (the plan, the manager's state).
type DocRev struct {
	Rev  int64           `json:"rev"`
	At   int64           `json:"at"`
	By   string          `json:"by"`
	Body json.RawMessage `json:"body,omitempty"`
}

// span is where a line is in its file, without its end.
type span struct {
	off int64
	n   int64
}

// savedEvent is a line of the events' file. The events of a request are written at once, and From is the number
// of the first of them: so it can be told later which lines were written together.
type savedEvent struct {
	EventRecord
	From int64 `json:"from,omitempty"` // left out in the first one itself
}

func (e savedEvent) from() int64 {
	if e.From == 0 {
		return e.Seq
	}
	return e.From
}

// eventAt is an event in its file.
type eventAt struct {
	span
	seq    int64
	origin string
	oid    oidKey
}

// oidKey stands for an event's origin and oid: of the same length whatever they are.
type oidKey [16]byte

func keyOfOid(origin, oid string) oidKey {
	sum := sha256.Sum256([]byte(origin + "\x00" + oid))
	return oidKey(sum[:16])
}

type eventLog struct {
	made int64 // the later the project was opened here the larger: one that is made again is another
	file *lineFile
	recs []eventAt // numbered upwards, with gaps where older ones were dropped
	has  map[oidKey]struct{}
}

// last is the newest event's number (0: none). The newest is never dropped.
func (l *eventLog) last() int64 {
	if len(l.recs) == 0 {
		return 0
	}
	return l.recs[len(l.recs)-1].seq
}

func (l *eventLog) push(at span, seq int64, origin, oid string) {
	k := keyOfOid(origin, oid)
	l.recs = append(l.recs, eventAt{span: at, seq: seq, origin: origin, oid: k})
	l.has[k] = struct{}{}
}

// revAt is a revision in its document's file; at and by are what the history tells of it.
type revAt struct {
	span
	rev  int64
	at   int64
	by   string
	what [16]byte
}

// contentKey stands for what was signed of closed content: its writer, nonce and cipher text.
func contentKey(body json.RawMessage) [16]byte {
	var c struct{ Kid, N, C string }
	signed := []byte(body)
	if json.Unmarshal(body, &c) == nil {
		signed = []byte(c.Kid + "\x00" + c.N + "\x00" + c.C)
	}
	sum := sha256.Sum256(signed)
	return [16]byte(sum[:16])
}

type docLog struct {
	file *lineFile
	revs []revAt
}

// current is the newest revision number (0: none).
func (l *docLog) current() int64 {
	if len(l.revs) == 0 {
		return 0
	}
	return l.revs[len(l.revs)-1].rev
}

// Documents other than these keep only their last keepRevisions revisions (the board and the
// manager's state change all the time; the plan's history is worth keeping).
var fullHistory = map[string]bool{"plan": true}

const (
	keepRevisions = 10
	compactAfter  = 100
)

// Store holds the hub's data in memory and on disk.
//
// Five locks, taken only in this order: keysTurn, mu, keysMu, vaultsMu, devicesMu. Events and documents are written to the
// disk under mu, keys under keysTurn: nobody who only reads them, or writes something else, waits for that. The
// devices have one of their own, so that taking a device out waits for nothing that it, or anybody else, has the
// hub write.
type Store struct {
	dir string
	max quota

	mu       sync.RWMutex // projects, with their events, documents and files
	projects map[string]*Project
	events   map[string]*eventLog
	docs     map[string]map[string]*docLog
	made     int64 // projects opened so far

	// keysTurn: one change of the keys after another, each with its write. The grants change only under both locks,
	// so either of them is enough to read them.
	keysTurn sync.Mutex
	keysMu   sync.RWMutex
	grants   map[string][]Grant // by project

	devicesMu sync.RWMutex
	devices   map[string]*Device

	vaultsMu sync.Mutex // all of vaults, also while one is written
	vaults   *vaultStore

	audit    *auditLog // what devices of the hub did
	openings *auditLog // what anybody may cause: a log of its own, so that it pushes nothing out of the other
}

// ErrConflict: the document changed since the revision the writer started from.
var ErrConflict = errors.New("conflict")

// OpenStore reads what is in dir (creating it).
func OpenStore(dir string) (*Store, error) {
	for _, d := range []string{dir, filepath.Join(dir, "events"), filepath.Join(dir, "docs"), filepath.Join(dir, "keys")} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, err
		}
		_ = os.Chmod(d, 0o700)
	}
	s := &Store{dir: dir, max: defaultQuota, devices: map[string]*Device{}, projects: map[string]*Project{}, events: map[string]*eventLog{}, docs: map[string]map[string]*docLog{}, grants: map[string][]Grant{}}
	if err := readJSON(filepath.Join(dir, "devices.json"), &s.devices); err != nil {
		return nil, err
	}
	lighten(s.devices)
	if err := readJSON(filepath.Join(dir, "projects.json"), &s.projects); err != nil {
		return nil, err
	}
	for id := range s.projects {
		if !projectPattern.MatchString(id) {
			return nil, fmt.Errorf("projects.json: bad id %q", id)
		}
	}
	if err := s.splitKeys(); err != nil {
		return nil, fmt.Errorf("keys.json: %w", err)
	}
	for id := range s.projects {
		if err := s.loadEvents(id); err != nil {
			return nil, err
		}
		if err := s.loadDocs(id); err != nil {
			return nil, err
		}
		if err := s.loadGrants(id); err != nil {
			return nil, err
		}
	}
	var err error
	if s.vaults, err = openVaults(filepath.Join(dir, "vaults")); err != nil {
		return nil, err
	}
	if s.audit, err = openAudit(filepath.Join(dir, "audit")); err != nil {
		return nil, err
	}
	if s.openings, err = openAudit(filepath.Join(dir, "audit-open")); err != nil {
		return nil, err
	}
	return s, nil
}

// Close closes the open files.
func (s *Store) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, l := range s.events {
		l.file.close()
	}
	for _, docs := range s.docs {
		for _, l := range docs {
			l.file.close()
		}
	}
	s.vaultsMu.Lock()
	s.vaults.close()
	s.vaultsMu.Unlock()
	s.audit.close()
	s.openings.close()
}

func readJSON(file string, into any) error {
	raw, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, into)
}

// syncFile makes sure that what was written is on the disk. The tests put a slow disk in its place.
var syncFile = (*os.File).Sync

// writeJSON writes a whole file and renames it into place, so it is never half written.
func writeJSON(file string, value any) error {
	raw, err := json.MarshalIndent(value, "", " ")
	if err != nil {
		return err
	}
	tmp := file + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(append(raw, '\n'))
	if err == nil {
		err = syncFile(f)
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(tmp, file)
	}
	if err != nil {
		_ = os.Remove(tmp) // on a full disk it only takes room
	}
	return err
}

// readLines reads one JSON object per line, one line in memory at a time. What a crash left of the last write is
// dropped, and the file cut to the lines before it: a last line that is broken or cut short and, where several are
// written at once, also a broken one with others behind it, when "together" says of each of those that it was
// written with it. A broken line anywhere else is an error: what was saved is not thrown away.
func readLines(file string, each func(at span, line []byte) error, together func(line []byte) bool) (*lineFile, error) {
	f, err := os.OpenFile(file, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	l, err := scanLines(f, each, together)
	if err != nil {
		_ = f.Close()
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	return l, nil
}

func scanLines(f *os.File, each func(at span, line []byte) error, together func(line []byte) bool) (*lineFile, error) {
	r := bufio.NewReaderSize(f, 64<<10)
	var good int64
lines:
	for {
		line, err := r.ReadBytes('\n')
		if errors.Is(err, io.EOF) {
			break // the end, or no newline: cut short
		}
		if err != nil {
			return nil, err
		}
		n := int64(len(line))
		if len(bytes.TrimSpace(line)) > 0 {
			if bad := each(span{good, n - 1}, line[:n-1]); bad != nil {
				for {
					rest, err := r.ReadBytes('\n')
					if len(bytes.TrimSpace(rest)) > 0 && (together == nil || !together(rest)) {
						return nil, bad
					}
					if errors.Is(err, io.EOF) {
						break lines // nothing but the last write is broken: drop it from here
					}
					if err != nil {
						return nil, err
					}
				}
			}
		}
		good += n
	}
	if end, err := f.Seek(0, io.SeekEnd); err != nil {
		return nil, err
	} else if good < end {
		if err := f.Truncate(good); err != nil {
			return nil, err
		}
	}
	return openLines(f)
}

// lineFile is a file with one JSON object per line, open for more of them.
type lineFile struct {
	file *os.File
	// end is where its last whole line ends; torn: there may be something after that.
	end  int64
	torn bool
}

func openLines(f *os.File) (*lineFile, error) {
	end, err := f.Seek(0, io.SeekEnd)
	if err != nil {
		return nil, err
	}
	return &lineFile{file: f, end: end}, nil
}

// add writes one line, or nothing: what a full disk took of a line is cut off again. The next line would
// be written behind it, and a hub that finds such a line in the middle of a file does not start.
func (l *lineFile) add(value any) error {
	raw, err := json.Marshal(value)
	if err != nil {
		return err
	}
	_, err = l.addRaw(raw)
	return err
}

// addRaw is add for what is JSON already; it tells where the line is.
func (l *lineFile) addRaw(raw []byte) (span, error) {
	off, err := l.addLines(append(raw, '\n'))
	return span{off, int64(len(raw))}, err
}

// addLines writes lines that are whole already, all of them or none, in one go: the disk is waited for once,
// however many they are. It tells where the first begins.
func (l *lineFile) addLines(text []byte) (int64, error) {
	if err := l.mend(); err != nil {
		return 0, err
	}
	l.torn = true
	_, err := l.file.Write(text)
	if err == nil {
		err = syncFile(l.file)
	}
	if err != nil {
		_ = l.mend() // or before the next line
		return 0, err
	}
	off := l.end
	l.end += int64(len(text))
	l.torn = false
	return off, nil
}

// mend cuts off what is behind the last whole line.
func (l *lineFile) mend() error {
	if !l.torn {
		return nil
	}
	if err := l.file.Truncate(l.end); err != nil {
		return err
	}
	if _, err := l.file.Seek(l.end, io.SeekStart); err != nil {
		return err
	}
	l.torn = false
	return nil
}

func (l *lineFile) close() { _ = l.file.Close() }

// read gives one line.
func (l *lineFile) read(at span) ([]byte, error) {
	raw := make([]byte, at.n)
	if _, err := l.file.ReadAt(raw, at.off); err != nil {
		return nil, err
	}
	return raw, nil
}

// keep writes the file anew with only these lines (renamed into place) and closes the old one. It tells
// where they are now. When it cannot, the longer file stays as it was.
func (l *lineFile) keep(path string, lines []span) (*lineFile, []span, error) {
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_RDWR, 0o600)
	if err != nil {
		return nil, nil, err
	}
	w := bufio.NewWriterSize(f, 256<<10)
	at := make([]span, len(lines))
	var end int64
	for i, from := range lines {
		if _, err = io.Copy(w, io.NewSectionReader(l.file, from.off, from.n)); err != nil {
			break
		}
		if err = w.WriteByte('\n'); err != nil {
			break
		}
		at[i] = span{end, from.n}
		end += from.n + 1
	}
	if err == nil {
		err = w.Flush()
	}
	if err == nil {
		err = syncFile(f)
	}
	if err == nil {
		err = os.Rename(tmp, path)
	}
	if err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return nil, nil, err
	}
	l.close()
	return &lineFile{file: f, end: end}, at, nil
}

func (s *Store) eventsPath(id string) string { return filepath.Join(s.dir, "events", id+".jsonl") }

func (s *Store) loadEvents(id string) error {
	l := &eventLog{has: map[oidKey]struct{}{}}
	names := map[string]string{} // each origin once in memory
	f, err := readLines(s.eventsPath(id), func(at span, line []byte) error {
		var r savedEvent
		if err := json.Unmarshal(line, &r); err != nil {
			return err
		}
		if r.Seq <= l.last() {
			return fmt.Errorf("event %d out of order", r.Seq)
		}
		if _, ok := names[r.Origin]; !ok {
			names[r.Origin] = r.Origin
		}
		l.push(at, r.Seq, names[r.Origin], r.Oid)
		return nil
	}, func(line []byte) bool {
		// The broken one is at least the next after the last that is whole: whatever was written after it was
		// saved begins with a later one.
		var r savedEvent
		return json.Unmarshal(line, &r) != nil || (r.Seq > l.last() && r.from() <= l.last()+1)
	})
	if err != nil {
		return err
	}
	s.made++
	l.file, l.made = f, s.made
	s.events[id] = l
	return nil
}

func (s *Store) loadDocs(id string) error {
	dir := filepath.Join(s.dir, "docs", id)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	s.docs[id] = map[string]*docLog{}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, e := range entries {
		name, ok := cutSuffix(e.Name(), ".jsonl")
		if !ok || !docPattern.MatchString(name) {
			continue
		}
		l, err := s.openDoc(id, name)
		if err != nil {
			return err
		}
		// Empty: somebody only asked for it, with a hub before this one.
		if len(l.revs) == 0 {
			l.file.close()
			continue
		}
		s.docs[id][name] = l
	}
	return nil
}

func cutSuffix(s, suffix string) (string, bool) {
	if len(s) > len(suffix) && s[len(s)-len(suffix):] == suffix {
		return s[:len(s)-len(suffix)], true
	}
	return "", false
}

func (s *Store) docPath(id, name string) string {
	return filepath.Join(s.dir, "docs", id, name+".jsonl")
}

// openDoc opens a document's file, and makes it when there is none: only for one that is written.
func (s *Store) openDoc(id, name string) (*docLog, error) {
	l := &docLog{}
	f, err := readLines(s.docPath(id, name), func(at span, line []byte) error {
		var r DocRev
		if err := json.Unmarshal(line, &r); err != nil {
			return err
		}
		if r.Rev <= l.current() {
			return fmt.Errorf("revision %d out of order", r.Rev)
		}
		l.revs = append(l.revs, revAt{span: at, rev: r.Rev, at: r.At, by: r.By, what: contentKey(r.Body)})
		return nil
	}, nil)
	if err != nil {
		return nil, err
	}
	l.file = f
	return l, nil
}

// compact rewrites a document's file with its last n revisions only. When it cannot, the longer file
// stays, and the next revision tries again.
func (s *Store) compact(id, name string, l *docLog, n int) error {
	kept := append([]revAt(nil), l.revs[len(l.revs)-n:]...)
	lines := make([]span, n)
	for i, r := range kept {
		lines[i] = r.span
	}
	f, at, err := l.file.keep(s.docPath(id, name), lines)
	if err != nil {
		return err
	}
	for i := range kept {
		kept[i].span = at[i]
	}
	l.file, l.revs = f, kept
	return nil
}

// --- devices -------------------------------------------------------------------------------

// Devices, sorted by when they were added.
func (s *Store) Devices() []Device {
	s.devicesMu.RLock()
	defer s.devicesMu.RUnlock()
	out := make([]Device, 0, len(s.devices))
	for _, d := range s.devices {
		out = append(out, *d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt < out[j].CreatedAt })
	return out
}

// Device by id.
func (s *Store) Device(kid string) (Device, bool) {
	s.devicesMu.RLock()
	defer s.devicesMu.RUnlock()
	d, ok := s.devices[kid]
	if !ok {
		return Device{}, false
	}
	return *d, true
}

// ActiveKey is the public key of an active device.
func (s *Store) ActiveKey(kid string) (envelope.JWK, bool) {
	s.devicesMu.RLock()
	defer s.devicesMu.RUnlock()
	d, ok := s.devices[kid]
	if !ok || d.State != Active {
		return envelope.JWK{}, false
	}
	return d.JWK, true
}

// CountActive counts active devices.
func (s *Store) CountActive() int {
	s.devicesMu.RLock()
	defer s.devicesMu.RUnlock()
	n := 0
	for _, d := range s.devices {
		if d.State == Active {
			n++
		}
	}
	return n
}

// ChangesDevices: whether it may approve and revoke others. A computer may, and a key that asks for the
// person each time it signs; a phone with another key may not, as whoever holds the phone could sign
// with it. Kind and Strong are what the approving device signed (the setup code vouches for the first).
// Computers check the same for themselves (trust.ts): this keeps the registry from going ahead of them.
// A vault's service may not, whatever it says of its key.
func (d Device) ChangesDevices() bool { return d.Kind == "node" || (d.Strong && d.Kind != "vault") }

// active: whether the device is active. What a device saves is checked with this when its turn has come: what still
// waits when the device is revoked is not saved. Only what is on its way to the disk at that very moment gets there,
// one write at most, and counts as from before.
func (s *Store) active(kid string) bool {
	s.devicesMu.RLock()
	defer s.devicesMu.RUnlock()
	return s.isActive(kid)
}

// isActive is active for who holds the devices' lock.
func (s *Store) isActive(kid string) bool {
	d, ok := s.devices[kid]
	return ok && d.State == Active
}

// Revoke takes a device out, and with it every device it let in, and those let in by them: the computers do
// the same (trust.ts). All in one step, so that of two devices that revoke each other only the first does.
// "by" signed it and stays, also when the device taken out had let it in: it is the one the person holds.
// Returns the ids of those that were active, or an error and nothing is changed. For one that is out already it is
// errAlready, and nobody goes: those that are in stayed when it went.
func (s *Store) Revoke(kid, by string, env envelope.Envelope, now int64) ([]string, error) {
	s.devicesMu.Lock()
	defer s.devicesMu.Unlock()
	target, ok := s.devices[kid]
	if !ok {
		return nil, errNotFound
	}
	if !s.isActive(by) {
		return nil, errInactive
	}
	if target.State == Revoked {
		return nil, s.signedAnew(target, env)
	}
	out := map[string]bool{kid: true}
	for grew := true; grew; {
		grew = false
		for id, d := range s.devices {
			if !out[id] && out[d.ApprovedBy] && id != by {
				out[id] = true
				grew = true
			}
		}
	}
	var taken []string
	active, change := 0, false
	for id, d := range s.devices {
		switch {
		case d.State != Active:
		case out[id]:
			taken = append(taken, id)
		default:
			active++
			change = change || d.ChangesDevices()
		}
	}
	if len(taken) > 0 && active == 0 {
		return nil, errLastActive
	}
	if len(taken) > 0 && !change {
		return nil, errLastToChange
	}
	devices := maps.Clone(s.devices)
	for _, id := range append([]string{kid}, taken...) {
		next := *s.devices[id]
		next.State = Revoked
		next.RevokedAt = now
		if id == kid {
			next.Revocation = &env
		}
		devices[id] = &next
	}
	if err := s.saveDevices(devices); err != nil {
		return nil, err
	}
	sort.Strings(taken)
	return taken, nil
}

// saveDevices writes the list of devices as it will be, and then has it so; with an error it stays as it was. The
// caller holds the devices' lock.
func (s *Store) saveDevices(devices map[string]*Device) error {
	lighten(devices)
	if err := writeJSON(filepath.Join(s.dir, "devices.json"), devices); err != nil {
		return err
	}
	s.devices = devices
	return nil
}

// lighten takes out of the rows of devices that are out what nobody needs any more: the encryption key, and the
// approval. The approval stays when the device signed something that still counts, its own revocation too: a computer
// that was off meanwhile knows only by it that the signature was good.
func lighten(devices map[string]*Device) {
	signed := map[string]bool{}
	for _, d := range devices {
		followSigners(devices, d.Revocation, signed, false)
		if d.State != Revoked {
			followSigners(devices, d.Approval, signed, false)
		}
	}
	for id, d := range devices {
		if d.State != Revoked || (d.Enc == nil && (d.Approval == nil || signed[id])) {
			continue
		}
		next := *d
		next.Enc = nil
		if !signed[id] {
			next.Approval = nil
		}
		devices[id] = &next
	}
}

// followSigners notes who signed this, who signed the approval of that one, and so on; "out": also who took them out.
func followSigners(devices map[string]*Device, env *envelope.Envelope, signed map[string]bool, out bool) {
	if env == nil || signed[env.Kid] {
		return
	}
	signed[env.Kid] = true
	if d, ok := devices[env.Kid]; ok {
		followSigners(devices, d.Approval, signed, out)
		if out {
			followSigners(devices, d.Revocation, signed, out)
		}
	}
}

// fitDevices forgets devices that are out, those that went first before the others, until there are no more than max
// besides those that wait for approval. A device that is not in the list is not in either, and a computer that heard
// that it was taken out has noted that itself. One stays as long as somebody who is in goes back to it, so that a new
// computer can follow who let whom in. False: too many are left all the same.
func fitDevices(devices map[string]*Device, max int) bool {
	n, out, needed := 0, []*Device{}, map[string]bool{}
	for _, d := range devices {
		if d.State != Pending {
			n++
		}
		if d.State == Revoked {
			out = append(out, d)
		} else {
			followSigners(devices, d.Approval, needed, true)
		}
	}
	// Of those that went together first whoever only went along: the one with the revocation speaks for all.
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.RevokedAt != b.RevokedAt {
			return a.RevokedAt < b.RevokedAt
		}
		if (a.Revocation == nil) != (b.Revocation == nil) {
			return a.Revocation == nil
		}
		return a.Kid < b.Kid
	})
	for _, d := range out {
		if n > max && !needed[d.Kid] {
			delete(devices, d.Kid)
			n--
		}
	}
	return n <= max
}

// signedAnew keeps this revocation of a device that is out already when there is none that the others can go by: it
// went along with another one, or who signed for it was taken out since. The caller holds the devices' lock.
func (s *Store) signedAnew(d *Device, env envelope.Envelope) error {
	if by := d.Revocation; by != nil && (by.Kid == d.Kid || s.isActive(by.Kid)) {
		return errAlready
	}
	next := *d
	next.Revocation = &env
	devices := maps.Clone(s.devices)
	devices[d.Kid] = &next
	if err := s.saveDevices(devices); err != nil {
		return err
	}
	return errAlready
}

// PutDevice saves a device (whole file rewritten).
func (s *Store) PutDevice(d Device) error {
	s.devicesMu.Lock()
	defer s.devicesMu.Unlock()
	devices := maps.Clone(s.devices)
	devices[d.Kid] = &d
	return s.saveDevices(devices)
}

// UpdateDevice changes a device under the lock, for an active one ("by"); change returns an error to leave it as it was.
// ErrFull: one that is in now would be one too many.
func (s *Store) UpdateDevice(kid, by string, change func(*Device) error) (Device, error) {
	s.devicesMu.Lock()
	defer s.devicesMu.Unlock()
	if !s.isActive(by) {
		return Device{}, errInactive
	}
	d, ok := s.devices[kid]
	if !ok {
		return Device{}, errNotFound
	}
	next := *d
	if err := change(&next); err != nil {
		return Device{}, err
	}
	devices := maps.Clone(s.devices)
	devices[kid] = &next
	if d.State == Pending && next.State == Active && !fitDevices(devices, s.max.devices) {
		return Device{}, ErrFull
	}
	if err := s.saveDevices(devices); err != nil {
		return Device{}, err
	}
	return next, nil
}

// DropExpiredPending forgets pending devices nobody approved in time.
func (s *Store) DropExpiredPending(now int64) {
	s.devicesMu.Lock()
	defer s.devicesMu.Unlock()
	devices := maps.Clone(s.devices)
	maps.DeleteFunc(devices, func(_ string, d *Device) bool { return d.State == Pending && d.PairUntil < now })
	if len(devices) < len(s.devices) && s.saveDevices(devices) != nil {
		s.devices = devices // their time is over, whatever the file says
	}
}

// --- projects ------------------------------------------------------------------------------

// Projects, sorted by id.
func (s *Store) Projects() []Project {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Project, 0, len(s.projects))
	for _, p := range s.projects {
		out = append(out, *p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// HasProject tells whether the project exists.
func (s *Store) HasProject(id string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	_, ok := s.projects[id]
	return ok
}

// PutProject creates a project, or renames it.
func (s *Store) PutProject(id, name, by string, now int64) (Project, bool, error) {
	s.keysTurn.Lock() // one that makes room takes its keys along: none of them is on its way to the disk
	defer s.keysTurn.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.active(by) {
		return Project{}, false, errInactive
	}
	if p, ok := s.projects[id]; ok {
		if p.Name != name {
			p.Name = name
			if err := writeJSON(filepath.Join(s.dir, "projects.json"), s.projects); err != nil {
				return Project{}, false, err
			}
		}
		return *p, false, nil
	}
	own := 0
	for _, p := range s.projects {
		if p.CreatedBy == by {
			own++
		}
	}
	if own >= s.max.projectsOf {
		return Project{}, false, ErrFull
	}
	if len(s.projects) >= s.max.projects {
		if dropped, err := s.dropDeadProject(); err != nil {
			return Project{}, false, err
		} else if !dropped {
			return Project{}, false, ErrFull
		}
	}
	if err := s.loadEvents(id); err != nil {
		return Project{}, false, err
	}
	if err := s.loadDocs(id); err != nil {
		s.forget(id)
		return Project{}, false, err
	}
	if err := s.loadGrants(id); err != nil {
		s.forget(id)
		return Project{}, false, err
	}
	p := &Project{ID: id, Name: name, CreatedAt: now, CreatedBy: by}
	s.projects[id] = p
	if err := writeJSON(filepath.Join(s.dir, "projects.json"), s.projects); err != nil {
		delete(s.projects, id)
		s.forget(id)
		return Project{}, false, err
	}
	return *p, true, nil
}

// dropDeadProject removes a project that only devices which were taken out made and wrote in: nobody takes anything
// from there any more. Of several the one with the least in it. False: there is none. The caller holds the lock, and
// has its turn with the keys.
func (s *Store) dropDeadProject() (bool, error) {
	dead, least := "", int64(0)
	for id, p := range s.projects {
		if s.active(p.CreatedBy) || s.inUse(id) {
			continue
		}
		if size := s.events[id].file.end + s.docsSize(id); dead == "" || size < least || (size == least && id < dead) {
			dead, least = id, size
		}
	}
	if dead == "" {
		return false, nil
	}
	if _, err := s.dropProject(dead); err != nil {
		return false, err
	}
	return true, nil
}

// dropProject takes a project off the list, and then deletes all there is of it. With "err" nothing has changed;
// "left": it is off the list, but something of it is still on the disk. The caller holds the lock, and has its turn
// with the keys.
func (s *Store) dropProject(id string) (left, err error) {
	p := s.projects[id]
	delete(s.projects, id)
	if err := writeJSON(filepath.Join(s.dir, "projects.json"), s.projects); err != nil {
		s.projects[id] = p
		return nil, err
	}
	s.forget(id)
	events := os.Remove(s.eventsPath(id))
	if errors.Is(events, os.ErrNotExist) {
		events = nil
	}
	return errors.Join(events, os.RemoveAll(filepath.Join(s.dir, "docs", id)), os.RemoveAll(filepath.Join(s.dir, "files", id)), s.writeGrants(id, nil)), nil
}

// RemoveProject deletes a project that no computer shares any more, with all there is of it here. A computer that is
// in and has something in it may still have it open, also when it is off now: then it is errShared, and which ones.
// What "by" has in it itself does not count, as it signed this. Nor does what a phone has: it shares none.
func (s *Store) RemoveProject(id, by string) (sharers []string, left, err error) {
	s.keysTurn.Lock()
	defer s.keysTurn.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.active(by) {
		return nil, nil, errInactive
	}
	p, ok := s.projects[id]
	if !ok {
		return nil, nil, errNotFound
	}
	found := map[string]bool{}
	look := func(kid string) bool {
		if d, ok := s.Device(kid); ok && kid != by && d.State == Active && d.Kind == "node" {
			found[kid] = true
		}
		return false // on to the next one
	}
	look(p.CreatedBy)
	s.anyIn(id, look)
	if len(found) > 0 {
		return slices.Sorted(maps.Keys(found)), nil, errShared
	}
	left, err = s.dropProject(id)
	return nil, left, err
}

// inUse: whether a device that is in has something in a project: an event, a revision, or a key it gave. The caller
// holds the project's lock, and has its turn with the keys.
func (s *Store) inUse(id string) bool { return s.anyIn(id, s.active) }

// anyIn: whether "is" says yes to one of the devices that have something in a project. For who holds the same.
func (s *Store) anyIn(id string, is func(kid string) bool) bool {
	in := map[string]bool{} // each device is looked up once
	yes := func(kid string) bool {
		said, known := in[kid]
		if !known {
			said = is(kid)
			in[kid] = said
		}
		return said
	}
	for _, g := range s.grants[id] {
		if yes(g.From) {
			return true
		}
	}
	for _, l := range s.docs[id] {
		for _, r := range l.revs {
			if yes(r.by) {
				return true
			}
		}
	}
	for _, r := range s.events[id].recs {
		if yes(r.origin) {
			return true
		}
	}
	return false
}

// forget closes the files of a project that is not there any more, or was not made after all. The caller has its
// turn with the keys.
func (s *Store) forget(id string) {
	if l, ok := s.events[id]; ok {
		l.file.close()
	}
	for _, l := range s.docs[id] {
		l.file.close()
	}
	delete(s.events, id)
	delete(s.docs, id)
	s.setGrants(id, nil)
}

// --- events --------------------------------------------------------------------------------

// NewEvent is an event a device sends: its own id for it (oid) and the event.
type NewEvent struct {
	Oid   string          `json:"oid"`
	Event json.RawMessage `json:"event"`
}

// AppendEvents numbers and saves events, all or none, in one write; one sent again (same origin and oid) is not
// saved twice.
func (s *Store) AppendEvents(id, origin string, events []NewEvent, now int64) (added []EventRecord, last int64, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.active(origin) {
		return nil, 0, errInactive
	}
	l, ok := s.events[id]
	if !ok {
		return nil, 0, errNotFound
	}
	last = l.last()
	size := 0
	for _, e := range events {
		size += len(e.Event) + 512 // what stands around it
	}
	text := bytes.NewBuffer(make([]byte, 0, size))
	lines := json.NewEncoder(text)
	ends, fresh := make([]int64, 0, len(events)), map[oidKey]bool{}
	for _, e := range events {
		k := keyOfOid(origin, e.Oid)
		if _, dup := l.has[k]; dup || fresh[k] {
			continue
		}
		fresh[k] = true
		r := savedEvent{EventRecord: EventRecord{Seq: last + int64(len(added)) + 1, At: now, Origin: origin, Oid: e.Oid, Event: e.Event}}
		if len(added) > 0 {
			r.From = last + 1
		}
		if err := lines.Encode(r); err != nil {
			return nil, last, err
		}
		added, ends = append(added, r.EventRecord), append(ends, int64(text.Len()))
	}
	if len(added) == 0 {
		return nil, last, nil
	}
	if err := s.roomForEvents(id, int64(text.Len()), len(added)); err != nil {
		return nil, last, err
	}
	off, err := l.file.addLines(text.Bytes())
	if err != nil {
		return nil, last, err
	}
	begin := int64(0)
	for i, r := range added {
		l.push(span{off + begin, ends[i] - begin - 1}, r.Seq, origin, r.Oid)
		begin = ends[i]
	}
	return added, l.last(), nil
}

// eventsPage is about how much of a project's events is read at once: whoever wants more asks again.
const eventsPage = 2 << 20

// place is how far somebody is in the events of a project: up to this number, of the project that had this id then.
type place struct{ made, seq int64 }

// LastEvents tells the place of the newest event of each project (0: it has none).
func (s *Store) LastEvents() map[string]place {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make(map[string]place, len(s.events))
	for id, l := range s.events {
		out[id] = place{l.made, l.last()}
	}
	return out
}

// EventsAfter returns the next events after seq, up to limit and to eventsPage but at least one, and the
// last seq. Those that were dropped are left out.
func (s *Store) EventsAfter(id string, after int64, limit int) ([]EventRecord, int64, error) {
	s.mu.Lock() // one page is read at a time
	defer s.mu.Unlock()
	l, ok := s.events[id]
	if !ok {
		return nil, 0, errNotFound
	}
	out, err := l.after(after, limit, eventsPage)
	return out, l.last(), err
}

// eventsFrom is EventsAfter for who goes on from a place, up to about this many bytes; with where they are then. In a
// project that was made again since, they begin with its first event.
func (s *Store) eventsFrom(id string, at place, limit int, page int64) ([]EventRecord, place, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	l, ok := s.events[id]
	if !ok {
		return nil, at, errNotFound
	}
	if l.made != at.made {
		at = place{made: l.made}
	}
	out, err := l.after(at.seq, limit, page)
	if len(out) > 0 {
		at.seq = out[len(out)-1].Seq
	}
	return out, at, err
}

func (l *eventLog) after(after int64, limit int, page int64) ([]EventRecord, error) {
	out, size := []EventRecord{}, int64(0)
	for i := sort.Search(len(l.recs), func(i int) bool { return l.recs[i].seq > after }); i < len(l.recs) && len(out) < limit; i++ {
		if size += l.recs[i].n; size > page && len(out) > 0 {
			break
		}
		raw, err := l.file.read(l.recs[i].span)
		if err != nil {
			return nil, err
		}
		var r EventRecord
		if err := json.Unmarshal(raw, &r); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, nil
}

// --- documents -----------------------------------------------------------------------------

// Doc returns a document's revision (0 for the latest); rev 0 and no error when it has none.
func (s *Store) Doc(id, name string, rev int64) (DocRev, error) {
	s.mu.Lock() // one is read at a time
	defer s.mu.Unlock()
	if _, ok := s.projects[id]; !ok {
		return DocRev{}, errNotFound
	}
	l, ok := s.docs[id][name]
	if !ok {
		return DocRev{}, nil
	}
	i := len(l.revs) - 1
	if rev != 0 {
		i = sort.Search(len(l.revs), func(i int) bool { return l.revs[i].rev >= rev })
		if i == len(l.revs) || l.revs[i].rev != rev {
			return DocRev{}, errNotFound
		}
	}
	raw, err := l.file.read(l.revs[i].span)
	if err != nil {
		return DocRev{}, err
	}
	var r DocRev
	err = json.Unmarshal(raw, &r)
	return r, err
}

// PutDoc writes a new revision on top of base (the revision the writer read); ErrConflict if another came first.
func (s *Store) PutDoc(id, name string, base int64, body json.RawMessage, by string, now int64) (DocRev, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.active(by) {
		return DocRev{}, errInactive
	}
	if _, ok := s.projects[id]; !ok {
		return DocRev{}, errNotFound
	}
	var current int64
	what := contentKey(body)
	again := false
	if l, ok := s.docs[id][name]; ok {
		current = l.current()
		for _, r := range l.revs {
			again = again || r.what == what
		}
	}
	if base != current {
		return DocRev{Rev: current}, ErrConflict
	}
	// Signed once, for the revision that it was: putting it back takes no key, only a session.
	if again {
		return DocRev{}, errAgain
	}
	r := DocRev{Rev: current + 1, At: now, By: by, Body: body}
	raw, err := json.Marshal(r)
	if err != nil {
		return DocRev{}, err
	}
	if err := s.roomForDoc(id, name, int64(len(raw))+1); err != nil {
		return DocRev{}, err
	}
	l, had := s.docs[id][name]
	if !had {
		if l, err = s.openDoc(id, name); err != nil {
			return DocRev{}, err
		}
	}
	at, err := l.file.addRaw(raw)
	if err != nil {
		if !had {
			l.file.close()
		}
		return DocRev{}, err
	}
	l.revs = append(l.revs, revAt{span: at, rev: r.Rev, at: r.At, by: r.By, what: what})
	s.docs[id][name] = l
	if !fullHistory[name] && len(l.revs) > compactAfter {
		_ = s.compact(id, name, l, keepRevisions) // the revision is saved, whatever becomes of the older ones
	}
	return r, nil
}

// History lists a document's revisions, newest first, without their bodies.
func (s *Store) History(id, name string, limit int) ([]DocRev, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.projects[id]; !ok {
		return nil, errNotFound
	}
	out := []DocRev{}
	l, ok := s.docs[id][name]
	if !ok {
		return out, nil
	}
	for i := len(l.revs) - 1; i >= 0 && len(out) < limit; i-- {
		r := l.revs[i]
		out = append(out, DocRev{Rev: r.rev, At: r.at, By: r.by})
	}
	return out, nil
}

// --- content keys ---------------------------------------------------------------------------

// Grant is the key of one device's content in a project, closed for another device.
type Grant struct {
	From   string            `json:"from"`
	To     string            `json:"to"`
	Key    string            `json:"key"`
	At     int64             `json:"at"`
	Record envelope.Envelope `json:"record"`
}

// Keys kept for each pair of devices: enough to read what was written before the last changes of key.
const keepGrants = 50

// A device's grants in all projects together: past that its oldest go.
const maxGrantsOf = 4000

func (s *Store) grantsPath(id string) string { return filepath.Join(s.dir, "keys", id+".json") }

// splitKeys gives each project its own file for the keys that an older hub kept in one for all. What that one says
// counts more than what is there: a crash came before it was gone, or an older hub ran here once more.
func (s *Store) splitKeys() error {
	file, all := filepath.Join(s.dir, "keys.json"), map[string][]Grant{}
	if _, err := os.Stat(file); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err := readJSON(file, &all); err != nil {
		return err
	}
	for id := range s.projects {
		if list := all[id]; len(list) > 0 {
			if err := s.writeGrants(id, list); err != nil {
				return err
			}
		}
	}
	// In this order also after a power cut: the new files are there, then the old one is gone for good.
	if err := syncFolder(filepath.Join(s.dir, "keys")); err != nil {
		return err
	}
	if err := os.Remove(file); err != nil {
		return err
	}
	return syncFolder(s.dir)
}

func syncFolder(dir string) error {
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return syncFile(d)
}

// loadGrants reads a project's keys. Those given to a device that is out are left out: a crash came before they were
// dropped.
func (s *Store) loadGrants(id string) error {
	var list, kept []Grant
	if err := readJSON(s.grantsPath(id), &list); err != nil {
		return fmt.Errorf("keys/%s.json: %w", id, err)
	}
	for _, g := range list {
		if s.active(g.To) {
			kept = append(kept, g)
		}
	}
	if len(kept) != len(list) {
		_ = s.writeGrants(id, kept) // or at the next start
	}
	s.setGrants(id, kept)
	return nil
}

// writeGrants writes a project's keys, whole and renamed into place. The caller has its turn with the keys.
func (s *Store) writeGrants(id string, list []Grant) error {
	if len(list) > 0 {
		return writeJSON(s.grantsPath(id), list)
	}
	if err := os.Remove(s.grantsPath(id)); !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// setGrants puts a project's keys into memory. The caller has its turn with the keys.
func (s *Store) setGrants(id string, list []Grant) {
	s.keysMu.Lock()
	defer s.keysMu.Unlock()
	if len(list) > 0 {
		s.grants[id] = list
	} else {
		delete(s.grants, id)
	}
}

// PutGrants saves grants; one for the same devices and key replaces the older one.
func (s *Store) PutGrants(id string, grants []Grant) error {
	s.keysTurn.Lock()
	defer s.keysTurn.Unlock()
	if !s.HasProject(id) { // it stays while they are saved: one that makes room does it in its own turn
		return errNotFound
	}
	list := append([]Grant{}, s.grants[id]...)
	for _, g := range grants {
		if !s.active(g.From) {
			return errInactive
		}
		// Revoked a moment ago: it needs no key any more.
		if !s.active(g.To) {
			continue
		}
		kept := list[:0:0]
		pair := 0
		for i := len(list) - 1; i >= 0; i-- {
			o := list[i]
			if o.From == g.From && o.To == g.To {
				if o.Key == g.Key {
					continue
				}
				if pair++; pair >= keepGrants {
					continue
				}
			}
			kept = append(kept, o)
		}
		// Built from the newest back: turned round again.
		for i, j := 0, len(kept)-1; i < j; i, j = i+1, j-1 {
			kept[i], kept[j] = kept[j], kept[i]
		}
		list = append(kept, g)
	}
	list, err := s.fewerGrants(id, list, grants[0].From, len(grants))
	if err != nil {
		return err
	}
	if err := s.writeGrants(id, list); err != nil {
		return err
	}
	s.setGrants(id, list)
	return nil
}

// fewerGrants drops a device's oldest grants of this project while it has too many in all, but not the
// "added" ones at the end.
func (s *Store) fewerGrants(id string, list []Grant, from string, added int) ([]Grant, error) {
	of := func(list []Grant) (n int) {
		for _, g := range list {
			if g.From == from {
				n++
			}
		}
		return n
	}
	own := of(list)
	over := own - maxGrantsOf
	for other, l := range s.grants {
		if other != id {
			over += of(l)
		}
	}
	if over <= 0 {
		return list, nil
	}
	if over > own-added {
		return nil, ErrFull
	}
	kept := []Grant{}
	for _, g := range list {
		if g.From == from && over > 0 {
			over--
			continue
		}
		kept = append(kept, g)
	}
	return kept, nil
}

// Grants of a project that pass, oldest first.
func (s *Store) Grants(id string, want func(Grant) bool) ([]Grant, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	s.keysMu.RLock()
	defer s.keysMu.RUnlock()
	if _, ok := s.projects[id]; !ok {
		return nil, errNotFound
	}
	out := []Grant{}
	for _, g := range s.grants[id] {
		if want(g) {
			out = append(out, g)
		}
	}
	return out, nil
}

// DropGrantsTo forgets the keys given to these devices: in memory in all projects at once, then each file that had
// one is written once, with the turn given on in between. It may take its time, so nobody should wait for it; what a
// crash or a full disk leaves in a file is left out at the next start (loadGrants).
func (s *Store) DropGrantsTo(kids ...string) error {
	gone := map[string]bool{}
	for _, kid := range kids {
		gone[kid] = true
	}
	var changed []string
	s.keysTurn.Lock()
	s.keysMu.Lock()
	for id, list := range s.grants {
		kept := []Grant{}
		for _, g := range list {
			if !gone[g.To] {
				kept = append(kept, g)
			}
		}
		if len(kept) == len(list) {
			continue
		}
		changed = append(changed, id)
		if s.grants[id] = kept; len(kept) == 0 {
			delete(s.grants, id)
		}
	}
	s.keysMu.Unlock()
	s.keysTurn.Unlock()
	var failed error
	for _, id := range changed {
		s.keysTurn.Lock()
		err := s.writeGrants(id, s.grants[id])
		s.keysTurn.Unlock()
		if failed == nil {
			failed = err
		}
	}
	return failed
}

// --- audit ---------------------------------------------------------------------------------

// maxAudit is about how long an audit log may get before a new one starts; the one before it is kept.
const maxAudit = 4 << 20

// auditLog is a log that does not fill the disk: this file and the one before it, no more.
type auditLog struct {
	mu   sync.Mutex
	path string // without ".jsonl"
	max  int64
	line *lineFile
}

func openAudit(path string) (*auditLog, error) {
	f, err := os.OpenFile(path+".jsonl", os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	line, err := openLines(f)
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	return &auditLog{path: path, max: maxAudit, line: line}, nil
}

// add writes an entry. When a new file cannot be started it writes nothing, rather than on and on.
func (a *auditLog) add(entry map[string]any) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.line.end >= a.max {
		if err := os.Rename(a.path+".jsonl", a.path+".1.jsonl"); err != nil {
			return err
		}
		next, err := openAudit(a.path)
		if err != nil {
			_ = os.Rename(a.path+".1.jsonl", a.path+".jsonl")
			return err
		}
		a.line.close()
		a.line = next.line
	}
	return a.line.add(entry)
}

func (a *auditLog) close() {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.line.close()
}

// Audit appends what happened, who did it and from where (never a secret).
func (s *Store) Audit(entry map[string]any) { _ = s.audit.add(entry) }

// AuditOpening appends what somebody did who is not signed in.
func (s *Store) AuditOpening(entry map[string]any) { _ = s.openings.add(entry) }

// ReadAudit reads the audit log (tests).
func (s *Store) ReadAudit() []map[string]any {
	s.mu.RLock()
	defer s.mu.RUnlock()
	f, err := os.Open(filepath.Join(s.dir, "audit.jsonl"))
	if err != nil {
		return nil
	}
	defer f.Close()
	var out []map[string]any
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var m map[string]any
		if json.Unmarshal(sc.Bytes(), &m) == nil {
			out = append(out, m)
		}
	}
	return out
}

var (
	errNotFound     = errors.New("not found")
	errInactive     = errors.New("device not active")
	errAlready      = errors.New("that device is out already")
	errShared       = errors.New("a computer still shares this project")
	errAgain        = errors.New("that was a revision of this document already: close it anew")
	errLastActive   = errors.New("the last active device cannot be revoked")
	errLastToChange = errors.New("no device that can approve others would be left: approve another computer first, or revoke this one from there")
)
