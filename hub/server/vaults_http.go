package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// The vaults' part of the API (docs/cloud/protocol.md, "The vault"): what is asked, and how the hub says no.

type (
	rosterList []envelope.Envelope
	textList   []VaultText
)

func (l *rosterList) UnmarshalJSON(raw []byte) error {
	return readList(raw, (*[]envelope.Envelope)(l), maxRosterBatch)
}

func (l *textList) UnmarshalJSON(raw []byte) error {
	return readList(raw, (*[]VaultText)(l), maxVaultTexts)
}

const maxVaultTexts = 200

// join is somebody who wants into a vault, for ten minutes; in memory only.
type join struct {
	record envelope.Envelope
	until  time.Time
}

// vaultFail says no, in the same words for all of these: "why" is one of VaultProblem in packages/core/src/vault.ts.
func (s *Server) vaultFail(w http.ResponseWriter, id string, err error) {
	var conflict *vaultConflict
	say := func(status int, text string) { send(w, status, map[string]any{"error": text, "why": err.Error()}) }
	switch {
	case errors.As(err, &conflict):
		out := map[string]any{"error": "it does not follow what is here: read that first", "why": conflict.why, "roster": conflict.roster.N}
		if conflict.kid != "" {
			out["kid"], out["last"] = conflict.kid, conflict.last
		}
		send(w, http.StatusConflict, out)
	case errors.Is(err, errVaultGone):
		send(w, http.StatusGone, map[string]any{"error": err.Error(), "envelope": s.store.VaultRemoval(id)})
	case errors.Is(err, errNotFound):
		fail(w, http.StatusNotFound, "no such vault, or not for this device")
	case errors.Is(err, ErrFull):
		fail(w, http.StatusInsufficientStorage, "the vault is full, or there are too many")
	case errors.Is(err, envelope.ErrVaultSigner), errors.Is(err, envelope.ErrVaultLate):
		say(http.StatusForbidden, "not signed by somebody who may")
	case errors.Is(err, envelope.ErrVaultOrder):
		say(http.StatusConflict, "it does not follow what is here")
	case errors.Is(err, errVaultItems):
		fail(w, http.StatusBadRequest, "each new item needs its text, and nothing besides")
	default:
		for _, known := range []error{envelope.ErrVaultMalformed, envelope.ErrVaultSignature, envelope.ErrVaultMembers, envelope.ErrVaultKeys, envelope.ErrVaultHash, envelope.ErrVaultItem, envelope.ErrVaultWraps, envelope.ErrVaultRoster} {
			if errors.Is(err, known) {
				say(http.StatusBadRequest, "it does not count")
				return
			}
		}
		s.log.Printf("vault %s: %v", id, err)
		fail(w, http.StatusInternalServerError, "could not save")
	}
}

func (s *Server) vaultOf(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("vault")
	if !envelope.IsVaultID(id) {
		fail(w, http.StatusBadRequest, "bad vault id")
		return "", false
	}
	return id, true
}

func (s *Server) tellVault(n *VaultNews) {
	for _, kid := range n.to {
		s.to(kid, event{name: "vault", data: n})
	}
}

func (s *Server) listVaults(w http.ResponseWriter, r *http.Request, kid string) {
	s.sendList(w, r, "vaults", s.store.Vaults(kid))
}

// postRosters begins a vault, or goes on with one.
func (s *Server) postRosters(w http.ResponseWriter, r *http.Request, kid string) {
	id := ""
	if r.PathValue("vault") != "" {
		var ok bool
		if id, ok = s.vaultOf(w, r); !ok {
			return
		}
	}
	var req struct {
		Rosters rosterList `json:"rosters"`
	}
	if !s.readBody(w, r, maxVaultBody, &req) {
		return
	}
	if len(req.Rosters) == 0 || len(req.Rosters) > maxRosterBatch {
		fail(w, http.StatusBadRequest, "send 1 to 200 rosters")
		return
	}
	news, made, err := s.store.AddRosters(id, req.Rosters, kid, s.now())
	if err != nil {
		if id == "" { // for the answer that it was removed
			if first, bad := envelope.ReadRoster(req.Rosters[0], nil, s.now()); bad == nil {
				id = first.Vault
			}
		}
		s.vaultFail(w, id, err)
		return
	}
	status, what := http.StatusOK, "changed who is in a vault"
	if made {
		status, what = http.StatusCreated, "made a vault"
	}
	s.audit(r, kid, what, map[string]any{"vault": news.Vault, "roster": news.Roster})
	s.dropJoins(news)
	s.tellVault(news)
	send(w, status, news)
}

func (s *Server) getRosters(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.vaultOf(w, r)
	if !ok {
		return
	}
	rosters, last, kit, err := s.store.VaultRosters(id, kid, intParam(r, "after", 0, 0, 1<<53), s.now())
	if err != nil {
		s.vaultFail(w, id, err)
		return
	}
	size := 0
	for _, e := range rosters {
		size += len(e.Payload)
	}
	if !s.holds(w, r, size) {
		return
	}
	out := map[string]any{"rosters": rosters, "last": last}
	if kit > 0 {
		out["kit"] = kit
	}
	send(w, http.StatusOK, out)
}

func (s *Server) getChanges(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.vaultOf(w, r)
	if !ok {
		return
	}
	changes, last, err := s.store.VaultChanges(id, kid, intParam(r, "after", 0, 0, 1<<53), s.now())
	if err != nil {
		s.vaultFail(w, id, err)
		return
	}
	size := 0
	for _, c := range changes {
		size += len(c.Record.Payload)
	}
	if s.holds(w, r, size) {
		send(w, http.StatusOK, map[string]any{"changes": changes, "last": last})
	}
}

func (s *Server) postChange(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.vaultOf(w, r)
	if !ok {
		return
	}
	s.slowly(r)
	var req struct {
		Record envelope.Envelope `json:"record"`
		Bodies textList          `json:"bodies"`
		Again  bool              `json:"again"`
	}
	if !s.readBody(w, r, maxVaultBody, &req) {
		return
	}
	if len(req.Bodies) > maxVaultTexts {
		fail(w, http.StatusBadRequest, "send up to 200 items")
		return
	}
	news, seq, err := s.store.AddChange(id, kid, req.Record, req.Bodies, req.Again, s.now())
	var left *leftBehind
	if errors.As(err, &left) {
		s.log.Printf("vault %s: what was replaced could not be deleted: %v", id, left)
		err = nil
	}
	if err != nil {
		s.vaultFail(w, id, err)
		return
	}
	if news != nil { // not one that was here already
		s.auditOften(r, kid, "changed a vault", map[string]any{"vault": id, "seq": seq})
		s.tellVault(news)
	}
	send(w, http.StatusOK, map[string]any{"seq": seq})
}

func (s *Server) getItem(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.vaultOf(w, r)
	if !ok {
		return
	}
	ver := r.PathValue("ver")
	if !envelope.IsVaultHash(ver) {
		fail(w, http.StatusBadRequest, "bad item")
		return
	}
	text, err := s.store.VaultItem(id, kid, ver, s.now())
	if err != nil {
		s.vaultFail(w, id, err)
		return
	}
	if s.holds(w, r, len(text)) {
		send(w, http.StatusOK, map[string]any{"text": text})
	}
}

// --- who wants in ------------------------------------------------------------------------------

// postJoin keeps what a device says of itself until a phone of the vault lets it in. A phone brings what its strong key
// signed, with either of its keys; the vault's service what it signed itself.
func (s *Server) postJoin(w http.ResponseWriter, r *http.Request, kid string) {
	var req struct {
		Record envelope.Envelope `json:"record"`
	}
	if !s.readBody(w, r, maxBody, &req) {
		return
	}
	now := s.now()
	j, err := envelope.ReadJoin(req.Record, now)
	if err == nil && len(req.Record.Payload) > maxJoinBytes {
		err = envelope.ErrVaultMalformed
	}
	if err != nil {
		s.vaultFail(w, "", err)
		return
	}
	d, ok := s.store.Device(req.Record.Kid)
	may := ok && d.State == Active
	if j.Role == envelope.RolePhone {
		day, _ := envelope.DeviceID(j.Day)
		e, in := s.store.Device(day)
		may = may && d.Kind == "app" && d.Strong && in && e.State == Active && e.Kind == "app" && (kid == d.Kid || kid == day)
	} else {
		may = may && d.Kind == "vault" && kid == d.Kid
	}
	if !may {
		s.vaultFail(w, "", envelope.ErrVaultSigner)
		return
	}
	s.mu.Lock()
	for k, old := range s.joins {
		if now.After(old.until) {
			delete(s.joins, k)
		}
	}
	_, again := s.joins[d.Kid]
	if requestOf(r).ended || (!again && len(s.joins) >= maxJoins) {
		s.mu.Unlock()
		fail(w, http.StatusTooManyRequests, "too many wait to be let in")
		return
	}
	until := now.Add(joinTTL)
	s.joins[d.Kid] = join{req.Record, until}
	s.mu.Unlock()
	s.auditOften(r, kid, "wants into a vault", map[string]any{"role": j.Role})
	send(w, http.StatusOK, map[string]any{"until": until.UnixMilli()})
}

func (s *Server) getJoins(w http.ResponseWriter, r *http.Request, kid string) {
	if !s.store.InSomeVault(kid) {
		fail(w, http.StatusForbidden, "only a phone of a vault lets others in")
		return
	}
	now := s.now()
	s.mu.Lock()
	waiting := map[string]join{}
	for k, j := range s.joins {
		if !now.After(j.until) {
			waiting[k] = j
		}
	}
	s.mu.Unlock()
	records := []envelope.Envelope{}
	for k, j := range waiting {
		if s.store.active(k) { // not taken out since
			records = append(records, j.record)
		}
	}
	sort.Slice(records, func(i, j int) bool { return records[i].Kid < records[j].Kid })
	s.sendList(w, r, "records", records)
}

// dropJoins forgets those who are in now.
func (s *Server) dropJoins(n *VaultNews) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, kid := range n.to {
		delete(s.joins, kid)
	}
}

// --- the kit, and the end ----------------------------------------------------------------------

func (s *Server) vaultEnvelope(w http.ResponseWriter, r *http.Request, id, typ string) (envelope.Envelope, func(envelope.KeyOf) error, bool) {
	var req struct {
		Envelope envelope.Envelope `json:"envelope"`
	}
	if !s.readBody(w, r, maxBody, &req) {
		return req.Envelope, nil, false
	}
	return req.Envelope, func(keyOf envelope.KeyOf) error {
		p, err := envelope.Verify(req.Envelope, keyOf, envelope.Options{Aud: s.cfg.HubID, Types: []string{typ}, Now: s.now(), Seen: s.cmdSeen})
		if err != nil {
			return &refused{err}
		}
		var body struct {
			Vault string `json:"vault"`
		}
		if json.Unmarshal(p.Body, &body) != nil || body.Vault != id {
			return &refused{errors.New("for another vault")}
		}
		return nil
	}, true
}

// refused: an envelope that does not count, in the words of envelope.Verify.
type refused struct{ err error }

func (e *refused) Error() string { return e.err.Error() }

func (s *Server) readWithKit(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.vaultOf(w, r)
	if !ok {
		return
	}
	_, check, ok := s.vaultEnvelope(w, r, id, envelope.TypeVaultRead)
	if !ok {
		return
	}
	news, until, err := s.store.ReadWithKit(id, kid, check, s.now())
	var no *refused
	if errors.As(err, &no) {
		s.audit(r, kid, "reading a vault with its kit refused", map[string]any{"vault": id, "why": no.Error()})
		fail(w, http.StatusForbidden, no.Error())
		return
	}
	if err != nil {
		s.vaultFail(w, id, err)
		return
	}
	s.audit(r, kid, "reads a vault with its kit", map[string]any{"vault": id})
	s.tellVault(news)
	send(w, http.StatusOK, map[string]any{"until": until.UnixMilli()})
}

func (s *Server) removeVault(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.vaultOf(w, r)
	if !ok {
		return
	}
	e, check, ok := s.vaultEnvelope(w, r, id, envelope.TypeVaultRemove)
	if !ok {
		return
	}
	news, err := s.store.RemoveVault(id, kid, e, check, s.now())
	var no *refused
	var left *leftBehind
	switch {
	case errors.As(err, &no):
		fail(w, http.StatusForbidden, no.Error())
		return
	case errors.As(err, &left):
		s.log.Printf("vault %s is removed, but not all of its files could be deleted: %v", id, left)
	case err != nil:
		s.vaultFail(w, id, err)
		return
	}
	s.audit(r, kid, "removed a vault", map[string]any{"vault": id})
	s.tellVault(news)
	send(w, http.StatusOK, map[string]any{"vault": id, "state": "removed"})
}
