package server

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"sync"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// The hub keeps its data in plain files under one folder: what it saved is there after a crash or
// a restart, and a backup is a copy of the folder. Events and document revisions are only ever
// appended (one JSON object per line); devices and projects are small files written whole and
// renamed into place. Folders are 0700 and files 0600.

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

// Device is a computer (node), the phone or desktop app, or a browser, known by its public key.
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

type eventLog struct {
	file  *lineFile
	recs  []EventRecord
	byOid map[string]int64
}

type docLog struct {
	file *lineFile
	revs []DocRev
}

// current is the newest revision number (0: none).
func (l *docLog) current() int64 {
	if len(l.revs) == 0 {
		return 0
	}
	return l.revs[len(l.revs)-1].Rev
}

// Documents other than these keep only their last keepRevisions revisions (the board and the
// manager's state change all the time; the plan's history is worth keeping).
var fullHistory = map[string]bool{"plan": true}

const (
	keepRevisions = 10
	compactAfter  = 100
)

// Store holds the hub's data in memory and on disk.
type Store struct {
	dir      string
	mu       sync.RWMutex
	devices  map[string]*Device
	projects map[string]*Project
	events   map[string]*eventLog
	docs     map[string]map[string]*docLog
	grants   map[string][]Grant // by project
	audit    *auditLog          // what devices of the hub did
	openings *auditLog          // what anybody may cause: a log of its own, so that it pushes nothing out of the other
}

// ErrConflict: the document changed since the revision the writer started from.
var ErrConflict = errors.New("conflict")

// OpenStore reads what is in dir (creating it).
func OpenStore(dir string) (*Store, error) {
	for _, d := range []string{dir, filepath.Join(dir, "events"), filepath.Join(dir, "docs")} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, err
		}
		_ = os.Chmod(d, 0o700)
	}
	s := &Store{dir: dir, devices: map[string]*Device{}, projects: map[string]*Project{}, events: map[string]*eventLog{}, docs: map[string]map[string]*docLog{}, grants: map[string][]Grant{}}
	if err := readJSON(filepath.Join(dir, "devices.json"), &s.devices); err != nil {
		return nil, err
	}
	if err := readJSON(filepath.Join(dir, "projects.json"), &s.projects); err != nil {
		return nil, err
	}
	if err := readJSON(filepath.Join(dir, "keys.json"), &s.grants); err != nil {
		return nil, err
	}
	for id := range s.projects {
		if !projectPattern.MatchString(id) {
			return nil, fmt.Errorf("projects.json: bad id %q", id)
		}
		if err := s.loadEvents(id); err != nil {
			return nil, err
		}
		if err := s.loadDocs(id); err != nil {
			return nil, err
		}
	}
	var err error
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
		err = f.Sync()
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

// readLines reads one JSON object per line. A last line cut short (a crash while writing) is
// dropped and the file truncated to the lines that are whole; a bad line anywhere else is an error.
func readLines(file string, each func([]byte) error) (*lineFile, error) {
	f, err := os.OpenFile(file, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	good := 0
	for len(raw[good:]) > 0 {
		rest := raw[good:]
		i := bytes.IndexByte(rest, '\n')
		if i < 0 {
			break // no newline: cut short
		}
		line := rest[:i]
		if len(bytes.TrimSpace(line)) > 0 {
			if err := each(line); err != nil {
				if bytes.IndexByte(rest[i+1:], '\n') < 0 && len(bytes.TrimSpace(rest[i+1:])) == 0 {
					break // the last line is broken: drop it
				}
				_ = f.Close()
				return nil, fmt.Errorf("%s: %w", file, err)
			}
		}
		good += i + 1
	}
	if good < len(raw) {
		if err := f.Truncate(int64(good)); err != nil {
			_ = f.Close()
			return nil, err
		}
	}
	l, err := openLines(f)
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	return l, nil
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
	if err := l.mend(); err != nil {
		return err
	}
	l.torn = true
	n, err := l.file.Write(append(raw, '\n'))
	if err == nil {
		err = l.file.Sync()
	}
	if err != nil {
		_ = l.mend() // or before the next line
		return err
	}
	l.end += int64(n)
	l.torn = false
	return nil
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

func (s *Store) loadEvents(id string) error {
	l := &eventLog{byOid: map[string]int64{}}
	f, err := readLines(filepath.Join(s.dir, "events", id+".jsonl"), func(line []byte) error {
		var r EventRecord
		if err := json.Unmarshal(line, &r); err != nil {
			return err
		}
		if r.Seq != int64(len(l.recs))+1 {
			return fmt.Errorf("event %d out of order", r.Seq)
		}
		l.recs = append(l.recs, r)
		l.byOid[r.Origin+"\x00"+r.Oid] = r.Seq
		return nil
	})
	if err != nil {
		return err
	}
	l.file = f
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
		if _, err := s.openDoc(id, name); err != nil {
			return err
		}
	}
	return nil
}

func cutSuffix(s, suffix string) (string, bool) {
	if len(s) > len(suffix) && s[len(s)-len(suffix):] == suffix {
		return s[:len(s)-len(suffix)], true
	}
	return "", false
}

func (s *Store) openDoc(id, name string) (*docLog, error) {
	if l, ok := s.docs[id][name]; ok {
		return l, nil
	}
	l := &docLog{}
	f, err := readLines(filepath.Join(s.dir, "docs", id, name+".jsonl"), func(line []byte) error {
		var r DocRev
		if err := json.Unmarshal(line, &r); err != nil {
			return err
		}
		if r.Rev <= l.current() || (len(l.revs) == 0 && r.Rev < 1) {
			return fmt.Errorf("revision %d out of order", r.Rev)
		}
		l.revs = append(l.revs, r)
		return nil
	})
	if err != nil {
		return nil, err
	}
	l.file = f
	s.docs[id][name] = l
	return l, nil
}

// compact rewrites a document's file with its last revisions only (renamed into place). When it cannot,
// the longer file stays, and the next revision tries again.
func (s *Store) compact(id, name string, l *docLog) error {
	keep := l.revs[len(l.revs)-keepRevisions:]
	file := filepath.Join(s.dir, "docs", id, name+".jsonl")
	tmp := file + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	next := &lineFile{file: f}
	for _, r := range keep {
		if err := next.add(r); err != nil {
			next.close()
			_ = os.Remove(tmp)
			return err
		}
	}
	if err := os.Rename(tmp, file); err != nil {
		next.close()
		_ = os.Remove(tmp)
		return err
	}
	l.file.close()
	l.file = next
	l.revs = append([]DocRev(nil), keep...)
	return nil
}

// --- devices -------------------------------------------------------------------------------

// Devices, sorted by when they were added.
func (s *Store) Devices() []Device {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Device, 0, len(s.devices))
	for _, d := range s.devices {
		out = append(out, *d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt < out[j].CreatedAt })
	return out
}

// Device by id.
func (s *Store) Device(kid string) (Device, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	d, ok := s.devices[kid]
	if !ok {
		return Device{}, false
	}
	return *d, true
}

// ActiveKey is the public key of an active device.
func (s *Store) ActiveKey(kid string) (envelope.JWK, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	d, ok := s.devices[kid]
	if !ok || d.State != Active {
		return envelope.JWK{}, false
	}
	return d.JWK, true
}

// CountActive counts active devices.
func (s *Store) CountActive() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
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
func (d Device) ChangesDevices() bool { return d.Kind == "node" || d.Strong }

// active: whether the device is active (the caller holds the lock). What a device saves is checked with this
// at the moment it is saved: a request that began before the device was revoked changes nothing after it.
func (s *Store) active(kid string) bool {
	d, ok := s.devices[kid]
	return ok && d.State == Active
}

// Revoke takes a device out, and with it every device it let in, and those let in by them: the computers do
// the same (trust.ts). All in one step, so that of two devices that revoke each other only the first does.
// "by" signed it and stays, also when the device taken out had let it in: it is the one the person holds.
// Returns the ids of those that were active, or an error and nothing is changed.
func (s *Store) Revoke(kid, by string, env envelope.Envelope, now int64) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	target, ok := s.devices[kid]
	if !ok {
		return nil, errNotFound
	}
	if !s.active(by) {
		return nil, errInactive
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
	before := map[string]*Device{kid: target}
	for _, id := range taken {
		before[id] = s.devices[id]
	}
	for id, d := range before {
		next := *d
		next.State = Revoked
		next.RevokedAt = now
		if id == kid {
			next.Revocation = &env
		}
		s.devices[id] = &next
	}
	if err := writeJSON(filepath.Join(s.dir, "devices.json"), s.devices); err != nil {
		for id, d := range before {
			s.devices[id] = d
		}
		return nil, err
	}
	sort.Strings(taken)
	return taken, nil
}

// PutDevice saves a device (whole file rewritten).
func (s *Store) PutDevice(d Device) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	before, had := s.devices[d.Kid]
	next := d
	s.devices[d.Kid] = &next
	err := writeJSON(filepath.Join(s.dir, "devices.json"), s.devices)
	if err != nil && had {
		s.devices[d.Kid] = before
	} else if err != nil {
		delete(s.devices, d.Kid)
	}
	return err
}

// UpdateDevice changes a device under the lock, for an active one ("by"); change returns an error to leave it as it was.
func (s *Store) UpdateDevice(kid, by string, change func(*Device) error) (Device, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.active(by) {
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
	s.devices[kid] = &next
	if err := writeJSON(filepath.Join(s.dir, "devices.json"), s.devices); err != nil {
		s.devices[kid] = d
		return Device{}, err
	}
	return next, nil
}

// DropExpiredPending forgets pending devices nobody approved in time.
func (s *Store) DropExpiredPending(now int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	changed := false
	for kid, d := range s.devices {
		if d.State == Pending && d.PairUntil < now {
			delete(s.devices, kid)
			changed = true
		}
	}
	if changed {
		_ = writeJSON(filepath.Join(s.dir, "devices.json"), s.devices)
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
	if err := s.loadEvents(id); err != nil {
		return Project{}, false, err
	}
	if err := s.loadDocs(id); err != nil {
		return Project{}, false, err
	}
	p := &Project{ID: id, Name: name, CreatedAt: now, CreatedBy: by}
	s.projects[id] = p
	if err := writeJSON(filepath.Join(s.dir, "projects.json"), s.projects); err != nil {
		delete(s.projects, id)
		return Project{}, false, err
	}
	return *p, true, nil
}

// --- events --------------------------------------------------------------------------------

// NewEvent is an event a device sends: its own id for it (oid) and the event.
type NewEvent struct {
	Oid   string          `json:"oid"`
	Event json.RawMessage `json:"event"`
}

// AppendEvents numbers and saves events; one sent again (same origin and oid) is not saved twice.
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
	for _, e := range events {
		key := origin + "\x00" + e.Oid
		if _, dup := l.byOid[key]; dup {
			continue
		}
		r := EventRecord{Seq: int64(len(l.recs)) + 1, At: now, Origin: origin, Oid: e.Oid, Event: e.Event}
		if err := l.file.add(r); err != nil {
			return added, int64(len(l.recs)), err
		}
		l.recs = append(l.recs, r)
		l.byOid[key] = r.Seq
		added = append(added, r)
	}
	return added, int64(len(l.recs)), nil
}

// EventsAfter returns up to limit events after seq, and the last seq.
func (s *Store) EventsAfter(id string, after int64, limit int) ([]EventRecord, int64, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	l, ok := s.events[id]
	if !ok {
		return nil, 0, errNotFound
	}
	last := int64(len(l.recs))
	if after < 0 {
		after = 0
	}
	if after >= last {
		return []EventRecord{}, last, nil
	}
	end := after + int64(limit)
	if end > last {
		end = last
	}
	out := make([]EventRecord, end-after)
	copy(out, l.recs[after:end])
	return out, last, nil
}

// --- documents -----------------------------------------------------------------------------

// Doc returns a document's revision (0 for the latest); rev 0 and no error when it has none.
func (s *Store) Doc(id, name string, rev int64) (DocRev, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.projects[id]; !ok {
		return DocRev{}, errNotFound
	}
	l, err := s.openDoc(id, name)
	if err != nil {
		return DocRev{}, err
	}
	if len(l.revs) == 0 {
		return DocRev{}, nil
	}
	if rev == 0 {
		return l.revs[len(l.revs)-1], nil
	}
	first := l.revs[0].Rev
	if rev < first || rev > l.current() {
		return DocRev{}, errNotFound
	}
	return l.revs[rev-first], nil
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
	l, err := s.openDoc(id, name)
	if err != nil {
		return DocRev{}, err
	}
	current := l.current()
	if base != current {
		return DocRev{Rev: current}, ErrConflict
	}
	r := DocRev{Rev: current + 1, At: now, By: by, Body: body}
	if err := l.file.add(r); err != nil {
		return DocRev{}, err
	}
	l.revs = append(l.revs, r)
	if !fullHistory[name] && len(l.revs) > compactAfter {
		_ = s.compact(id, name, l) // the revision is saved, whatever becomes of the older ones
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
	l, err := s.openDoc(id, name)
	if err != nil {
		return nil, err
	}
	out := []DocRev{}
	for i := len(l.revs) - 1; i >= 0 && len(out) < limit; i-- {
		r := l.revs[i]
		out = append(out, DocRev{Rev: r.Rev, At: r.At, By: r.By})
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

// PutGrants saves grants; one for the same devices and key replaces the older one.
func (s *Store) PutGrants(id string, grants []Grant) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.projects[id]; !ok {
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
	return s.saveGrants(id, list)
}

func (s *Store) saveGrants(id string, list []Grant) error {
	before, had := s.grants[id]
	s.grants[id] = list
	if err := writeJSON(filepath.Join(s.dir, "keys.json"), s.grants); err != nil {
		if had {
			s.grants[id] = before
		} else {
			delete(s.grants, id)
		}
		return err
	}
	return nil
}

// Grants of a project that pass, oldest first.
func (s *Store) Grants(id string, want func(Grant) bool) ([]Grant, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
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

// DropGrantsTo forgets the keys given to these devices.
func (s *Store) DropGrantsTo(kids ...string) error {
	gone := map[string]bool{}
	for _, kid := range kids {
		gone[kid] = true
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, list := range s.grants {
		kept := []Grant{}
		for _, g := range list {
			if !gone[g.To] {
				kept = append(kept, g)
			}
		}
		if len(kept) != len(list) {
			if err := s.saveGrants(id, kept); err != nil {
				return err
			}
		}
	}
	return nil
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
	errLastActive   = errors.New("the last active device cannot be revoked")
	errLastToChange = errors.New("no device that can approve others would be left: approve another computer first, or revoke this one from there")
)
