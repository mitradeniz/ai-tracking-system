package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// Files: an image that goes with a command. Closed by the sender with a key that travels in the
// command's box, so the hub keeps bytes it cannot read, for a day at most: whoever takes the file
// deletes it. How many may wait, of one device and of all, is in quota.go.

const (
	fileKeep    = 24 * time.Hour
	maxFileBody = 8 << 20
	// fileTime is how long a file may take on its way: a large one over a slow network needs more than the
	// minute that main.go gives a request. The devices wait as long.
	fileTime = 2 * time.Minute
)

var filePattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

// ErrFull: the hub keeps no more of that.
var ErrFull = errors.New("full")

// errShare: no more of that from this device.
var errShare = fmt.Errorf("%w: the share of this device", ErrFull)

// A file's name says whose it is, so that its share is known after a restart too: "<id>.<kid>.json".
// Before devices had a share it was "<id>.json": such a file is found all the same and counts for nobody.
func (s *Store) filePath(project, id, by string) string {
	return filepath.Join(s.dir, "files", project, id+"."+by+".json")
}

func fileOwner(name string) string {
	_, by, _ := strings.Cut(strings.TrimSuffix(name, ".json"), ".")
	return by
}

// findFile tells where the file with this id is, whoever sent it; "" when there is none. The caller
// holds the lock.
func (s *Store) findFile(project, id string) string {
	dir := filepath.Join(s.dir, "files", project)
	files, _ := os.ReadDir(dir)
	for _, f := range files {
		if strings.HasPrefix(f.Name(), id+".") {
			return filepath.Join(dir, f.Name())
		}
	}
	return ""
}

// waiting: how many files wait to be taken, and how large they are.
type waiting struct {
	count int
	size  int64
}

func (w waiting) add(size int64) waiting { return waiting{w.count + 1, w.size + size} }

// sweepFiles removes the ones past their day and tells what is left, in all and of this device.
// The caller holds the lock.
func (s *Store) sweepFiles(now time.Time, by string) (all, own waiting) {
	projects, _ := os.ReadDir(filepath.Join(s.dir, "files"))
	for _, p := range projects {
		dir := filepath.Join(s.dir, "files", p.Name())
		files, _ := os.ReadDir(dir)
		for _, f := range files {
			info, err := f.Info()
			if err != nil {
				continue
			}
			if now.Sub(info.ModTime()) > fileKeep {
				_ = os.Remove(filepath.Join(dir, f.Name()))
				continue
			}
			all = all.add(info.Size())
			if by != "" && fileOwner(f.Name()) == by {
				own = own.add(info.Size())
			}
		}
	}
	return all, own
}

// SweepFiles removes the files past their day.
func (s *Store) SweepFiles(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sweepFiles(now, "")
}

// PutFile keeps a closed file of an active device, within its share and what fits in all; an id is used once.
func (s *Store) PutFile(project, id, by string, body []byte, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.active(by) {
		return errInactive
	}
	if _, ok := s.projects[project]; !ok {
		return errNotFound
	}
	all, own := s.sweepFiles(now, by)
	if s.findFile(project, id) != "" {
		return ErrConflict
	}
	if own = own.add(int64(len(body))); own.count > s.max.filesOf || own.size > s.max.fileBytesOf {
		return errShare
	}
	if all = all.add(int64(len(body))); all.count > s.max.files || all.size > s.max.fileBytes {
		return ErrFull
	}
	file := s.filePath(project, id, by)
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if errors.Is(err, os.ErrExist) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	_, err = f.Write(body)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(file)
		return err
	}
	return os.Chtimes(file, now, now)
}

// File reads a closed file that is not past its day.
func (s *Store) File(project, id string, now time.Time) ([]byte, error) {
	s.mu.Lock() // one is read at a time
	defer s.mu.Unlock()
	file := s.findFile(project, id)
	if file == "" {
		return nil, errNotFound
	}
	info, err := os.Stat(file)
	if err != nil || now.Sub(info.ModTime()) > fileKeep {
		return nil, errNotFound
	}
	return os.ReadFile(file)
}

// DropFile deletes a file; one that is not there is fine.
func (s *Store) DropFile(project, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if file := s.findFile(project, id); file != "" {
		_ = os.Remove(file)
	}
}

func (s *Server) fileOf(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	project, ok := s.projectOf(w, r)
	if !ok {
		return "", "", false
	}
	id := r.PathValue("file")
	if !filePattern.MatchString(id) {
		fail(w, http.StatusBadRequest, "bad file id")
		return "", "", false
	}
	return project, id, true
}

// slowly gives a request of a signed-in device the time a file may take.
func (s *Server) slowly(r *http.Request) {
	q := requestOf(r)
	s.mu.Lock()
	defer s.mu.Unlock()
	if q.ended {
		return
	}
	until := time.Now().Add(fileTime)
	_ = q.rc.SetReadDeadline(until)
	_ = q.rc.SetWriteDeadline(until.Add(10 * time.Second)) // for the answer
}

func (s *Server) putFile(w http.ResponseWriter, r *http.Request, kid string) {
	project, id, ok := s.fileOf(w, r)
	if !ok {
		return
	}
	s.slowly(r)
	var body json.RawMessage
	if !s.readBody(w, r, maxFileBody, &body) {
		return
	}
	raw := []byte(strings.TrimSpace(string(body)))
	if !envelope.ClosedFile(raw) {
		fail(w, http.StatusBadRequest, "the file must be closed by the sender")
		return
	}
	switch err := s.store.PutFile(project, id, kid, raw, s.now()); {
	case errors.Is(err, errInactive):
		fail(w, http.StatusUnauthorized, err.Error())
	case errors.Is(err, errNotFound):
		fail(w, http.StatusNotFound, "unknown project")
	case errors.Is(err, ErrConflict):
		fail(w, http.StatusConflict, "there is a file with that id")
	case errors.Is(err, errShare):
		fail(w, http.StatusInsufficientStorage, "too many files of this device wait to be taken: try again later")
	case errors.Is(err, ErrFull):
		fail(w, http.StatusInsufficientStorage, "too many files wait to be taken: try again later")
	case err != nil:
		fail(w, http.StatusInternalServerError, "could not save")
	default:
		send(w, http.StatusOK, map[string]any{"file": id})
	}
}

func (s *Server) getFile(w http.ResponseWriter, r *http.Request, _ string) {
	project, id, ok := s.fileOf(w, r)
	if !ok {
		return
	}
	s.slowly(r)
	raw, err := s.store.File(project, id, s.now())
	if err != nil {
		fail(w, http.StatusNotFound, "no such file")
		return
	}
	if !s.holds(w, r, len(raw)) {
		return
	}
	send(w, http.StatusOK, json.RawMessage(raw))
}

func (s *Server) dropFile(w http.ResponseWriter, r *http.Request, _ string) {
	project, id, ok := s.fileOf(w, r)
	if !ok {
		return
	}
	s.store.DropFile(project, id)
	send(w, http.StatusOK, map[string]any{"file": id})
}
