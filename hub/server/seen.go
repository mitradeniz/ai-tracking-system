package server

import (
	"maps"
	"path/filepath"
	"time"
)

// seenEvery: how often the hub writes down at most when it saw the devices last. In between it knows in memory, and it
// writes when it stops: only a hub that breaks off gives a time that is up to this old.
const seenEvery = 10 * time.Minute

func (s *Server) seenPath() string { return filepath.Join(s.cfg.DataDir, "seen.json") }

func (s *Server) loadSeen() {
	seen := map[string]int64{}
	if err := readJSON(s.seenPath(), &seen); err != nil {
		// It is only shown: not worth a hub that does not start.
		s.log.Printf("could not read when the devices were seen last: %v", err)
		return
	}
	if seen != nil {
		s.seen = seen
	}
}

// saw notes that a signed-in device is there now: with each request, and while its stream is open.
func (s *Server) saw(kid string) {
	now := s.now()
	s.mu.Lock()
	s.seen[kid] = now.UnixMilli()
	due := now.Sub(s.seenSaved).Abs() >= seenEvery
	if due {
		s.seenSaved = now // also when it cannot be written: not tried again at each request
	}
	s.mu.Unlock()
	if due {
		s.SaveSeen()
	}
}

// SaveSeen writes down when the devices were seen last, those that are connected as of now. The hub calls it when it stops.
func (s *Server) SaveSeen() {
	s.savingSeen.Lock() // the last one to write has seen all changes
	defer s.savingSeen.Unlock()
	now := s.now().UnixMilli()
	s.mu.Lock()
	for kid := range s.streams {
		if s.online(kid) {
			s.seen[kid] = now
		}
	}
	seen := maps.Clone(s.seen)
	s.mu.Unlock()
	// Of a device that is out nothing is kept.
	for kid := range seen {
		if !s.store.active(kid) {
			delete(seen, kid)
			s.mu.Lock()
			delete(s.seen, kid)
			s.mu.Unlock()
		}
	}
	if err := writeJSON(s.seenPath(), seen); err != nil {
		s.log.Printf("could not save when the devices were seen last: %v", err)
	}
}

// listedDevice is a device as the others see it in the list: what the registry has, and whether it is there now. That
// stands here and not in Device, so that it gets into no other answer and not into the registry's file.
type listedDevice struct {
	Device
	// Only of active devices. Online: it has a stream open.
	Online *bool `json:"online,omitempty"`
	// When it was seen last, for one that is not online; missing when the hub does not know.
	SeenAt int64 `json:"seenAt,omitempty"`
}

func (s *Server) listedDevices() []listedDevice {
	devices := s.store.Devices()
	out := make([]listedDevice, len(devices))
	now := s.now().UnixMilli()
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, d := range devices {
		out[i].Device = d
		if d.State != Active {
			continue
		}
		online := s.online(d.Kid)
		out[i].Online = &online
		if !online {
			out[i].SeenAt = min(s.seen[d.Kid], now)
		}
	}
	return out
}
