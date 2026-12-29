package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// What a device gets over its stream (server-sent events): new events of its projects, documents
// that changed, commands for it, results of its commands, devices approved or revoked, leases.

type event struct {
	name string
	data any
}

// message is an event as it is sent.
type message struct {
	name string
	data []byte
}

func (m message) size() int { return len(m.data) + 100 }

// subscriber is a stream. Whoever does not read it may not fill the hub's memory: of events and commands, which
// the hub has anyway, it only knows how far it is, and what is small waits up to maxWaiting.
type subscriber struct {
	q        *request
	projects map[string]bool // nil: every project
	at       int64           // the later it opened the larger
	wake     chan struct{}   // there is something new for it

	// s.mu:
	waiting []message
	going   int             // the size of the message that is being sent
	command int64           // the last command it was sent
	behind  map[string]bool // projects that may have events it was not sent
}

func (sub *subscriber) rouse() {
	select {
	case sub.wake <- struct{}{}:
	default:
	}
}

// offer lets a message wait; a subscriber that cannot keep up is dropped (it comes back and asks for what it
// needs). False when it is over (s.mu held).
func (sub *subscriber) offer(m message) bool {
	if sub.q.ended {
		return false
	}
	if sub.q.held+int64(m.size()) > streamHeld+maxWaiting {
		sub.q.end()
		return false
	}
	sub.q.held += int64(m.size())
	sub.waiting = append(sub.waiting, m)
	sub.rouse()
	return true
}

func (sub *subscriber) wants(project string) bool {
	return project == "" || sub.projects == nil || sub.projects[project]
}

// endOldStreams makes room for one more: a device that connects again may have left some behind (s.mu held).
func (s *Server) endOldStreams(kid string) {
	open := make([]*subscriber, 0, len(s.streams[kid]))
	for sub := range s.streams[kid] {
		if !sub.q.ended {
			open = append(open, sub)
		}
	}
	sort.Slice(open, func(i, j int) bool { return open[i].at < open[j].at })
	for i := 0; i <= len(open)-maxStreams; i++ {
		open[i].q.end()
	}
}

func (s *Server) message(e event) (message, bool) {
	raw, err := json.Marshal(e.data)
	if err != nil {
		s.log.Printf("could not tell of a %s: %v", e.name, err)
	}
	return message{e.name, raw}, err == nil
}

// broadcast sends to every stream that follows the project ("" for all).
func (s *Server) broadcast(project string, e event) {
	m, ok := s.message(e)
	if !ok {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, subs := range s.streams {
		for sub := range subs {
			if sub.wants(project) {
				sub.offer(m)
			}
		}
	}
}

// to sends to the streams of one device.
func (s *Server) to(kid string, e event) {
	m, ok := s.message(e)
	if !ok {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for sub := range s.streams[kid] {
		sub.offer(m)
	}
}

// moreEvents tells the streams that follow the project that it has new events.
func (s *Server) moreEvents(project string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, subs := range s.streams {
		for sub := range subs {
			if sub.wants(project) {
				sub.behind[project] = true
				sub.rouse()
			}
		}
	}
}

// moreCommands tells a device's streams that there is a command for it; false if it has none (s.mu held).
func (s *Server) moreCommands(kid string) bool {
	told := false
	for sub := range s.streams[kid] {
		if !sub.q.ended {
			sub.rouse()
			told = true
		}
	}
	return told
}

// next takes what a stream is sent next besides events; the one before is sent.
func (s *Server) next(sub *subscriber) (message, bool) {
	s.mu.Lock()
	sub.q.held -= int64(sub.going)
	sub.going = 0
	if len(sub.waiting) > 0 {
		m := sub.waiting[0]
		sub.waiting[0] = message{} // the list goes on, its content does not
		sub.waiting = sub.waiting[1:]
		sub.going = m.size()
		s.mu.Unlock()
		return m, true
	}
	sub.waiting = nil
	c := s.commandFor(sub.q.kid, sub.command)
	if c == nil {
		s.mu.Unlock()
		return message{}, false
	}
	sub.command = c.nth
	c.sent = true
	env := c.env
	s.mu.Unlock()
	return s.message(event{name: "command", data: map[string]any{"envelope": env}})
}

// nextBehind takes a project that may have events for a stream; "" when there is none.
func (s *Server) nextBehind(sub *subscriber) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id := range sub.behind {
		delete(sub.behind, id)
		return id
	}
	return ""
}

// streamWriter writes to a stream piece by piece. Each has its own time: a slow reader takes as long as it
// needs, and one that does not read at all holds nothing for long.
type streamWriter struct {
	s *Server
	q *request
	w http.ResponseWriter
}

var errOver = errors.New("the stream is over")

// more gives the next piece its time. Looked at each time: a stream that is far behind has more to send when
// it ends.
func (sw streamWriter) more() error {
	sw.s.mu.Lock()
	defer sw.s.mu.Unlock()
	if sw.q.ended || sw.s.now().After(sw.q.exp) {
		return errOver
	}
	if err := sw.q.rc.SetWriteDeadline(time.Now().Add(sw.s.stall)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		return err
	}
	return nil
}

func (sw streamWriter) Write(p []byte) (int, error) {
	done := 0
	for done < len(p) {
		if err := sw.more(); err != nil {
			return done, err
		}
		n, err := sw.w.Write(p[done:min(done+streamPiece, len(p))])
		done += n
		if err != nil {
			return done, err
		}
	}
	return done, nil
}

// send writes one message, or only a comment when it has no name; false when the stream is over.
func (sw streamWriter) send(m message) bool {
	parts := [][]byte{[]byte("event: " + m.name + "\ndata: "), m.data, []byte("\n\n")}
	if m.name == "" {
		parts = [][]byte{[]byte(": ping\n\n")}
	}
	for _, part := range parts {
		if _, err := sw.Write(part); err != nil {
			return false
		}
	}
	return sw.more() == nil && sw.q.rc.Flush() == nil
}

// Online tells whether a device has a stream open now.
func (s *Server) Online(kid string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.online(kid)
}

// online is Online for who holds s.mu.
func (s *Server) online(kid string) bool {
	for sub := range s.streams[kid] {
		if !sub.q.ended {
			return true
		}
	}
	return false
}

// stream: GET /v1/stream?projects=a,b&after=a:12,b:40. Events after each cursor, then what comes; a project
// without a cursor gets only what comes. Without "projects", every project. What waits for this device, its
// commands too, does not wait for the events before it.
func (s *Server) stream(w http.ResponseWriter, r *http.Request, kid string) {
	q := requestOf(r)
	var projects map[string]bool
	if list := strings.TrimSpace(r.URL.Query().Get("projects")); list != "" {
		projects = map[string]bool{}
		for _, p := range strings.Split(list, ",") {
			if projectPattern.MatchString(p) {
				projects[p] = true
			}
		}
	}
	cursors := map[string]int64{}
	for _, c := range strings.Split(r.URL.Query().Get("after"), ",") {
		id, seq, ok := strings.Cut(c, ":")
		n, err := strconv.ParseInt(seq, 10, 64)
		if ok && err == nil && projectPattern.MatchString(id) && n >= 0 {
			cursors[id] = n
		}
	}
	// A vault's service hears of no project, whatever it asks for.
	if d, ok := s.store.Device(kid); !ok || d.Kind == "vault" {
		projects, cursors = map[string]bool{}, map[string]int64{}
	}
	sub := &subscriber{q: q, projects: projects, wake: make(chan struct{}, 1), behind: map[string]bool{}}
	out := streamWriter{s, q, w}
	// Where it begins in each project: at the cursor, or with what comes from now on.
	sent := s.store.LastEvents()
	for id, after := range cursors {
		if last, ok := sent[id]; ok && after < last.seq {
			sent[id] = place{last.made, after}
		}
	}
	switch err := out.more(); {
	case errors.Is(err, errOver):
		fail(w, http.StatusUnauthorized, "session expired")
		return
	case err != nil:
		fail(w, http.StatusInternalServerError, "cannot stream")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	// Its connection ends with it, and is not handed on to another device by a proxy.
	h.Set("Connection", "close")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	s.mu.Lock()
	if s.streams[kid] == nil {
		s.streams[kid] = map[*subscriber]struct{}{}
	}
	s.opened++
	sub.at = s.opened
	q.held += streamHeld
	s.endOldStreams(kid)
	s.streams[kid][sub] = struct{}{}
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.streams[kid], sub)
		if len(s.streams[kid]) == 0 {
			delete(s.streams, kid)
		}
		s.mu.Unlock()
		s.saw(kid)
	}()
	// It is told of new events from here on. Each project is looked at once: what came meanwhile is there.
	now := s.store.LastEvents()
	s.mu.Lock()
	for id := range now {
		if sub.wants(id) {
			sub.behind[id] = true
		}
	}
	s.mu.Unlock()

	hello, _ := s.message(event{name: "hello", data: map[string]any{"kid": kid, "hub": s.cfg.HubID, "at": s.now().UnixMilli()}})
	if !out.send(hello) {
		return
	}
	// The session's end is the stream's too: the device signs in again and comes back with its cursors.
	over := time.NewTimer(q.exp.Sub(s.now()))
	defer over.Stop()
	ping := time.NewTicker(keepAlive)
	defer ping.Stop()
	for {
		m, some := s.next(sub)
		if some && !out.send(m) {
			return
		}
		// In turn with some events: neither holds the other up on a slow connection.
		if id := s.nextBehind(sub); id != "" {
			at, ok := s.sendEvents(out, id, sent[id])
			if !ok {
				return
			}
			if at != sent[id] {
				sent[id] = at
				s.mu.Lock()
				sub.behind[id] = true
				s.mu.Unlock()
			}
			continue
		}
		if some {
			continue
		}
		select {
		case <-r.Context().Done():
			return
		case <-q.done:
			return
		case <-over.C:
			return
		case <-ping.C:
			if !out.send(message{}) {
				return
			}
			s.saw(kid)
		case <-sub.wake:
		}
	}
}

// sendEvents sends a project's next events from a place on, read from the disk for it, and tells where that ends.
// False when the stream is over; so it is when they cannot be read, or the device would never know of a gap.
func (s *Server) sendEvents(out streamWriter, id string, at place) (place, bool) {
	recs, end, err := s.store.eventsFrom(id, at, maxEventsBatch, streamPage)
	if errors.Is(err, errNotFound) {
		return at, true
	}
	if err != nil {
		s.log.Printf("could not read the events of %s for a stream: %v", id, err)
		return at, false
	}
	for _, rec := range recs {
		m, ok := s.message(event{name: "event", data: map[string]any{"project": id, "seq": rec.Seq, "at": rec.At, "origin": rec.Origin, "oid": rec.Oid, "event": rec.Event}})
		if ok && !out.send(m) {
			return at, false
		}
	}
	return end, true
}

// --- commands ------------------------------------------------------------------------------

// postCommand: a device sends a command it signed to another device. The hub checks the
// signature too, so a stolen session token alone cannot send one; the computer checks it again
// against the keys it trusts, which the hub cannot change.
func (s *Server) postCommand(w http.ResponseWriter, r *http.Request, kid string) {
	var req struct {
		Envelope envelope.Envelope `json:"envelope"`
	}
	if !s.readBody(w, r, maxBody, &req) {
		return
	}
	if req.Envelope.Kid != kid {
		fail(w, http.StatusForbidden, "sign with this device's own key")
		return
	}
	pre, err := req.Envelope.Peek()
	if err != nil || pre.Typ != envelope.TypeCmd {
		fail(w, http.StatusBadRequest, "not a command envelope")
		return
	}
	if _, ok := s.store.ActiveKey(pre.Aud); !ok {
		fail(w, http.StatusNotFound, "the target is not an active device")
		return
	}
	p, err := envelope.Verify(req.Envelope, s.store.ActiveKey, envelope.Options{Aud: pre.Aud, Types: []string{envelope.TypeCmd}, Now: s.now(), Seen: s.cmdSeen})
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if !envelope.Boxed(p.Body) {
		fail(w, http.StatusBadRequest, "a command's content must be closed for the device it is for")
		return
	}
	now := s.now()
	s.mu.Lock()
	if requestOf(r).ended {
		s.mu.Unlock()
		fail(w, http.StatusUnauthorized, "session expired")
		return
	}
	s.dropOldCommands(now)
	queued, size := 0, len(req.Envelope.Payload)
	for _, c := range s.commands {
		if c.from == kid && c.to == p.Aud && c.result == nil {
			queued++
		}
	}
	if queued >= maxCommandQueue || !s.commandRoom(kid, size, "") {
		s.mu.Unlock()
		fail(w, http.StatusTooManyRequests, "too many commands wait for that device")
		return
	}
	s.posted++
	c := &command{jti: p.Jti, nth: s.posted, from: kid, to: p.Aud, exp: p.Exp, env: req.Envelope, size: size}
	s.commands[p.Jti] = c
	c.sent = s.moreCommands(p.Aud)
	s.mu.Unlock()
	// Taken out since it was looked at: what waited for it may have been deleted before this came.
	if !s.store.active(p.Aud) {
		s.mu.Lock()
		delete(s.commands, p.Jti)
		s.mu.Unlock()
		fail(w, http.StatusNotFound, "the target is not an active device")
		return
	}
	s.auditOften(r, kid, "sent a command", map[string]any{"to": p.Aud, "jti": p.Jti})
	send(w, http.StatusAccepted, map[string]any{"jti": p.Jti, "delivered": s.Online(p.Aud)})
}

// commandFor: the next command for a device that it has no result for and that is still valid; nil when there
// is none (s.mu held).
func (s *Server) commandFor(kid string, after int64) *command {
	s.dropOldCommands(s.now())
	var next *command
	for _, c := range s.commands {
		if c.to == kid && c.result == nil && c.nth > after && (next == nil || c.nth < next.nth) {
			next = c
		}
	}
	return next
}

// dropOldCommands forgets expired commands with no result, and results kept long enough (s.mu held).
func (s *Server) dropOldCommands(now time.Time) {
	for jti, c := range s.commands {
		if (c.result == nil && c.exp < now.UnixMilli()) || (c.result != nil && now.Sub(c.resultAt) > resultKeep) {
			delete(s.commands, jti)
		}
	}
}

// dropCommandsOf forgets what devices that were taken out had sent, and what waits for them (s.mu held).
func (s *Server) dropCommandsOf(gone map[string]bool) {
	maps.DeleteFunc(s.commands, func(_ string, c *command) bool { return gone[c.from] || (gone[c.to] && c.result == nil) })
}

// commandRoom forgets a device's oldest answered commands, but not "but", until this much more fits. False:
// those that wait for an answer are too many (s.mu held).
func (s *Server) commandRoom(from string, more int, but string) bool {
	size, done := more, []*command{}
	for _, c := range s.commands {
		if c.from == from {
			size += c.size
			if c.result != nil && c.jti != but {
				done = append(done, c)
			}
		}
	}
	sort.Slice(done, func(i, j int) bool { return done[i].resultAt.Before(done[j].resultAt) })
	for _, c := range done {
		if size <= maxCommandBytes {
			break
		}
		size -= c.size
		delete(s.commands, c.jti)
	}
	return size <= maxCommandBytes
}

func (s *Server) getCommand(w http.ResponseWriter, r *http.Request, kid string) {
	jti := r.PathValue("jti")
	s.mu.Lock()
	c, ok := s.commands[jti]
	var view map[string]any
	if ok && (c.from == kid || c.to == kid) {
		state := "waiting"
		if c.sent {
			state = "delivered"
		}
		if c.result != nil {
			state = "done"
		}
		view = map[string]any{"jti": jti, "to": c.to, "from": c.from, "state": state, "result": c.result}
	}
	s.mu.Unlock()
	if view == nil {
		fail(w, http.StatusNotFound, "unknown command")
		return
	}
	send(w, http.StatusOK, view)
}

// postResult: the computer that got a command says how it went; its sender is told.
func (s *Server) postResult(w http.ResponseWriter, r *http.Request, kid string) {
	jti := r.PathValue("jti")
	var req struct {
		Record envelope.Envelope `json:"record"`
	}
	if !s.readBody(w, r, maxBody, &req) {
		return
	}
	var body struct {
		Cmd string `json:"cmd"`
	}
	jwk, _ := s.store.ActiveKey(kid)
	if raw, err := envelope.VerifyRecord(req.Record, jwk, envelope.RecordResult, s.now()); err != nil || json.Unmarshal(raw, &body) != nil || body.Cmd != jti {
		fail(w, http.StatusBadRequest, "not a result of that command signed by this device")
		return
	}
	s.mu.Lock()
	c, ok := s.commands[jti]
	if !ok || c.to != kid {
		s.mu.Unlock()
		fail(w, http.StatusNotFound, "unknown command")
		return
	}
	if c.result != nil {
		s.mu.Unlock()
		fail(w, http.StatusConflict, "already answered")
		return
	}
	res := &commandResult{Jti: jti, From: kid, Record: req.Record, At: s.now().UnixMilli()}
	c.result = res
	c.resultAt = s.now()
	c.size += len(req.Record.Payload)
	s.commandRoom(c.from, 0, jti)
	from := c.from
	s.mu.Unlock()
	s.to(from, event{name: "result", data: res})
	send(w, http.StatusOK, map[string]any{"ok": true})
}

// --- leases --------------------------------------------------------------------------------

func (s *Server) leaseOf(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	id, ok := s.projectOf(w, r)
	if !ok {
		return "", "", false
	}
	name := r.PathValue("name")
	if name != "lead" {
		fail(w, http.StatusNotFound, "unknown lease")
		return "", "", false
	}
	if !s.store.HasProject(id) {
		fail(w, http.StatusNotFound, "unknown project")
		return "", "", false
	}
	return id, name, true
}

// savedLease is what the hub still has to know of a lease after a restart. Its holder counts on it and hears nothing
// of the restart: another computer that asks first would manage the project too.
type savedLease struct {
	Holder string `json:"holder,omitempty"`
	TTLMs  int64  `json:"ttlMs,omitempty"`
	Epoch  int64  `json:"epoch"`
}

func (s *Server) leasesPath() string { return filepath.Join(s.cfg.DataDir, "leases.json") }

// loadLeases: whoever had a lease has it for as long as it asked for once more, from now on; it renews it in that
// time if it is still there.
func (s *Server) loadLeases() {
	saved := map[string]savedLease{}
	if err := readJSON(s.leasesPath(), &saved); err != nil {
		// Worth half a minute's caution, not a hub that does not start.
		s.log.Printf("could not read who manages the projects: %v", err)
		return
	}
	for key, l := range saved {
		project, name, _ := strings.Cut(key, "/")
		if !s.store.HasProject(project) {
			continue
		}
		at := &Lease{Project: project, Name: name, Epoch: l.Epoch}
		if l.Holder != "" {
			at.Holder, at.ttl = l.Holder, min(time.Duration(l.TTLMs)*time.Millisecond, maxLeaseTTL)
			at.Until = s.now().Add(at.ttl).UnixMilli()
		}
		s.leases[key] = at
	}
}

// saveLeases is called when a holder changes, before it is told; a renewal changes nothing of it.
func (s *Server) saveLeases() {
	s.savingLeases.Lock() // the last one to write has seen all changes
	defer s.savingLeases.Unlock()
	held, now := map[string]savedLease{}, s.now().UnixMilli()
	s.mu.Lock()
	for key, l := range s.leases {
		if l.Holder != "" && l.Until >= now {
			held[key] = savedLease{Holder: l.Holder, TTLMs: l.ttl.Milliseconds(), Epoch: l.Epoch}
		} else if l.Epoch > 0 {
			held[key] = savedLease{Epoch: l.Epoch}
		}
	}
	s.mu.Unlock()
	if err := writeJSON(s.leasesPath(), held); err != nil {
		s.log.Printf("could not save who manages the projects: %v", err)
	}
}

// How long a device counts as wanting a lease after it asked.
const seekKeep = time.Minute

func (l *Lease) seek(kid string, now time.Time) {
	if l.sought == nil {
		l.sought = map[string]time.Time{}
	}
	l.sought[kid] = now
}

func (s *Server) leaseView(l *Lease, now time.Time) Lease {
	v := *l
	v.sought = nil
	v.Seekers = nil
	for kid, at := range l.sought {
		if now.Sub(at) > seekKeep {
			delete(l.sought, kid)
		} else if kid != l.Holder {
			v.Seekers = append(v.Seekers, kid)
		}
	}
	sort.Strings(v.Seekers)
	if v.Until < now.UnixMilli() {
		v.Holder = ""
		v.Until = 0
	}
	return v
}

func (s *Server) getLease(w http.ResponseWriter, r *http.Request, kid string) {
	id, name, ok := s.leaseOf(w, r)
	if !ok {
		return
	}
	// Only a computer can want it: its holder goes by who does.
	seeks := r.URL.Query().Get("seek") == "1" && s.computer(kid)
	s.mu.Lock()
	l := s.leases[id+"/"+name]
	if l == nil {
		l = &Lease{Project: id, Name: name}
		s.leases[id+"/"+name] = l
	}
	if seeks {
		l.seek(kid, s.now())
	}
	v := s.leaseView(l, s.now())
	s.mu.Unlock()
	send(w, http.StatusOK, v)
}

// takeLease: a computer takes a free (or expired) lease, or renews its own. 409 with the holder otherwise.
func (s *Server) takeLease(w http.ResponseWriter, r *http.Request, kid string) {
	id, name, ok := s.leaseOf(w, r)
	if !ok {
		return
	}
	if !s.computer(kid) {
		fail(w, http.StatusForbidden, "only a computer manages a project")
		return
	}
	var req struct {
		TTLMs int64 `json:"ttlMs"`
	}
	if !s.readBody(w, r, maxBody, &req) {
		return
	}
	ttl := time.Duration(req.TTLMs) * time.Millisecond
	if ttl < time.Second || ttl > maxLeaseTTL {
		fail(w, http.StatusBadRequest, fmt.Sprintf("ttlMs is 1000 to %d", maxLeaseTTL.Milliseconds()))
		return
	}
	now := s.now()
	key := id + "/" + name
	s.mu.Lock()
	if requestOf(r).ended {
		s.mu.Unlock()
		fail(w, http.StatusUnauthorized, "session expired")
		return
	}
	l := s.leases[key]
	if l == nil {
		l = &Lease{Project: id, Name: name}
		s.leases[key] = l
	}
	if l.Holder != "" && l.Holder != kid && l.Until >= now.UnixMilli() {
		l.seek(kid, now)
		v := s.leaseView(l, now)
		s.mu.Unlock()
		send(w, http.StatusConflict, v)
		return
	}
	changed := l.Holder != kid || l.Until < now.UnixMilli()
	if changed {
		l.Epoch++
	}
	l.Holder = kid
	l.ttl = ttl
	l.Until = now.Add(ttl).UnixMilli()
	v := s.leaseView(l, now)
	s.mu.Unlock()
	if changed {
		s.saveLeases()
		s.auditOften(r, kid, "took a lease", map[string]any{"project": id, "lease": name, "epoch": v.Epoch})
		s.broadcast(id, event{name: "lease", data: v})
	}
	send(w, http.StatusOK, v)
}

func (s *Server) dropLease(w http.ResponseWriter, r *http.Request, kid string) {
	id, name, ok := s.leaseOf(w, r)
	if !ok {
		return
	}
	key := id + "/" + name
	s.mu.Lock()
	l := s.leases[key]
	if l == nil || l.Holder != kid {
		s.mu.Unlock()
		fail(w, http.StatusConflict, "not the holder")
		return
	}
	l.Holder = ""
	l.Until = 0
	v := s.leaseView(l, s.now())
	s.mu.Unlock()
	s.saveLeases()
	s.broadcast(id, event{name: "lease", data: v})
	send(w, http.StatusOK, v)
}

// --- small things --------------------------------------------------------------------------

// limiter: token buckets per key.
type limiter struct {
	mu      sync.Mutex
	buckets map[string]*bucket
}

type bucket struct {
	tokens float64
	last   time.Time
}

func newLimiter() *limiter { return &limiter{buckets: map[string]*bucket{}} }

// allow takes one token; burst tokens at most, perMinute added back each minute.
func (l *limiter) allow(key string, burst, perMinute float64, now time.Time) bool {
	return l.take(key, 1, burst, perMinute, now)
}

// take takes n tokens, or none when there are fewer.
func (l *limiter) take(key string, n, burst, perMinute float64, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.buckets) > 50_000 {
		for k, b := range l.buckets {
			if now.Sub(b.last) > 10*time.Minute {
				delete(l.buckets, k)
			}
		}
	}
	b := l.buckets[key]
	if b == nil {
		b = &bucket{tokens: burst, last: now}
		l.buckets[key] = b
	}
	b.tokens += now.Sub(b.last).Minutes() * perMinute
	if b.tokens > burst {
		b.tokens = burst
	}
	b.last = now
	if b.tokens < n {
		return false
	}
	b.tokens -= n
	return true
}

func writeSecret(file, content string) error {
	f, err := os.OpenFile(file, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.WriteString(content); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

func removeSecret(file string) { _ = os.Remove(file) }
