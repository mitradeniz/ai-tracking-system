package server

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// How the computers are doing (docs/cloud/protocol.md): what each says of itself, closed for each device it trusts.
// The hub has the last of it, in memory only: it is of use while it is new, and a computer says it again when it
// connects, so nothing of it is written to the disk.

const (
	maxStatuses    = 200 // for so many devices at once
	maxStatusBytes = 8 << 10
)

type statusList []envelope.Envelope

func (l *statusList) UnmarshalJSON(raw []byte) error {
	return readList(raw, (*[]envelope.Envelope)(l), maxStatuses)
}

// putStatus takes the place of all that this computer said before: a device that is left out gets nothing any more.
func (s *Server) putStatus(w http.ResponseWriter, r *http.Request, kid string) {
	if !s.computer(kid) {
		fail(w, http.StatusForbidden, "only a computer says how it is doing")
		return
	}
	var req struct {
		Records statusList `json:"records"`
	}
	if !s.readBody(w, r, maxBody, &req) {
		return
	}
	if req.Records == nil || len(req.Records) > maxStatuses {
		fail(w, http.StatusBadRequest, fmt.Sprintf("send up to %d records", maxStatuses))
		return
	}
	jwk, ok := s.store.ActiveKey(kid)
	if !ok {
		fail(w, http.StatusUnauthorized, "not an active device")
		return
	}
	now := s.now()
	said := make(map[string]envelope.Envelope, len(req.Records))
	for _, e := range req.Records {
		var body struct {
			To  string          `json:"to"`
			Box json.RawMessage `json:"box"`
		}
		raw, err := envelope.VerifyRecord(e, jwk, envelope.RecordStatus, now)
		if err != nil || len(e.Payload) > maxStatusBytes || json.Unmarshal(raw, &body) != nil {
			fail(w, http.StatusBadRequest, "a record is not a status signed by this device")
			return
		}
		if closed, err := json.Marshal(map[string]any{"box": body.Box}); err != nil || !envelope.Boxed(closed) {
			fail(w, http.StatusBadRequest, "a status is not closed")
			return
		}
		// One that was taken out meanwhile gets nothing; the others do.
		if s.store.active(body.To) {
			said[body.To] = e
		}
	}
	// Whom to tell, before the hub shares the map: from then on a device that is taken out is deleted from it (s.mu).
	// Computers are told. An app asks while its screen shows it: a phone is not woken up each minute for this.
	type telling struct {
		to     string
		record envelope.Envelope
	}
	kept, tell := len(said), make([]telling, 0, len(said))
	for to, e := range said {
		if s.computer(to) {
			tell = append(tell, telling{to, e})
		}
	}
	own := requestOf(r)
	s.mu.Lock()
	// Taken out while this was read: nothing of it stays.
	if own.ended {
		s.mu.Unlock()
		fail(w, http.StatusUnauthorized, "not an active device")
		return
	}
	s.statuses[kid] = said
	s.mu.Unlock()
	for _, m := range tell {
		s.to(m.to, event{name: "status", data: map[string]any{"record": m.record}})
	}
	send(w, http.StatusOK, map[string]any{"saved": kept})
}

// getStatus: what the computers said last to this device.
func (s *Server) getStatus(w http.ResponseWriter, r *http.Request, kid string) {
	records := []envelope.Envelope{}
	s.mu.Lock()
	for _, said := range s.statuses {
		if e, ok := said[kid]; ok {
			records = append(records, e)
		}
	}
	s.mu.Unlock()
	s.sendList(w, r, "records", records)
}

// dropStatusesOf forgets what devices that were taken out said, and what was said to them (s.mu held).
func (s *Server) dropStatusesOf(gone map[string]bool) {
	for from, said := range s.statuses {
		if gone[from] {
			delete(s.statuses, from)
			continue
		}
		for to := range said {
			if gone[to] {
				delete(said, to)
			}
		}
	}
}
