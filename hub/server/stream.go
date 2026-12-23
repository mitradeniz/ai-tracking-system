package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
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

type subscriber struct {
	q        *request
	projects map[string]bool // nil: every project
	ch       chan event
	at       int64 // the later it opened the larger
}

// offer queues an event; a subscriber that cannot keep up is dropped (it comes back with its cursors).
// False when it is over (s.mu held).
func (sub *subscriber) offer(e event) bool {
	if sub.q.ended {
		return false
	}
	select {
	case sub.ch <- e:
		return true
	default:
		sub.q.end()
		return false
	}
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

// broadcast sends to every stream that follows the project ("" for all).
func (s *Server) broadcast(project string, e event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, subs := range s.streams {
		for sub := range subs {
			if sub.wants(project) {
				sub.offer(e)
			}
		}
	}
}

// to sends to the streams of one device; false if it has none.
func (s *Server) to(kid string, e event) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	sent := false
	for sub := range s.streams[kid] {
		sent = sub.offer(e) || sent
	}
	return sent
}

// Online tells whether a device has a stream open now.
func (s *Server) Online(kid string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for sub := range s.streams[kid] {
		if !sub.q.ended {
			return true
		}
	}
	return false
}

// stream: GET /v1/stream?projects=a,b&after=a:12,b:40. Events after each cursor are sent first,
// then what comes; a project without a cursor gets only what comes. Without "projects", every
// project. Commands waiting for this device come first.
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
	sub := &subscriber{q: q, projects: projects, ch: make(chan event, streamBuffer)}
	s.mu.Lock()
	ended := q.ended
	var err error
	if !ended {
		err = q.rc.SetWriteDeadline(time.Time{})
	}
	s.mu.Unlock()
	if ended {
		fail(w, http.StatusUnauthorized, "session expired")
		return
	}
	if err != nil && !errors.Is(err, http.ErrNotSupported) {
		fail(w, http.StatusInternalServerError, "cannot stream")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream; charset=utf-8")
	// Its connection ends with it, and is not handed on to another device by a proxy.
	h.Set("Connection", "close")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	// Register first, then replay: an event that arrives meanwhile may come twice (by seq the
	// client keeps the first), never not at all.
	s.mu.Lock()
	if s.streams[kid] == nil {
		s.streams[kid] = map[*subscriber]struct{}{}
	}
	s.opened++
	sub.at = s.opened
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
	}()

	// The session's end is the stream's too: the device signs in again and comes back with its cursors.
	over := time.NewTimer(q.exp.Sub(s.now()))
	defer over.Stop()
	write := func(e event) bool {
		// Looked at each time: a stream that is far behind has more to send when it ends.
		select {
		case <-q.done:
			return false
		default:
		}
		if s.now().After(q.exp) {
			return false
		}
		raw, err := json.Marshal(e.data)
		if err != nil {
			return true
		}
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", e.name, raw); err != nil {
			return false
		}
		return q.rc.Flush() == nil
	}
	if !write(event{name: "hello", data: map[string]any{"kid": kid, "hub": s.cfg.HubID, "at": s.now().UnixMilli()}}) {
		return
	}
	for id, after := range cursors {
		if !sub.wants(id) {
			continue
		}
		for {
			recs, last, err := s.store.EventsAfter(id, after, 1000)
			if err != nil {
				break
			}
			for _, rec := range recs {
				if !write(event{name: "event", data: map[string]any{"project": id, "seq": rec.Seq, "at": rec.At, "origin": rec.Origin, "oid": rec.Oid, "event": rec.Event}}) {
					return
				}
				after = rec.Seq
			}
			if after >= last || len(recs) == 0 {
				break
			}
		}
	}
	for _, c := range s.waitingFor(kid) {
		if !write(event{name: "command", data: map[string]any{"envelope": c}}) {
			return
		}
	}
	ping := time.NewTicker(keepAlive)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-q.done:
			return
		case <-over.C:
			return
		case <-ping.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil || q.rc.Flush() != nil {
				return
			}
		case e := <-sub.ch:
			if !write(e) {
				return
			}
		}
	}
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
	c := &command{jti: p.Jti, from: kid, to: p.Aud, exp: p.Exp, env: req.Envelope, size: size}
	s.commands[p.Jti] = c
	s.mu.Unlock()
	if s.to(p.Aud, event{name: "command", data: map[string]any{"envelope": req.Envelope}}) {
		s.mu.Lock()
		c.sent = true
		s.mu.Unlock()
	}
	s.audit(r, kid, "sent a command", map[string]any{"to": p.Aud, "jti": p.Jti})
	send(w, http.StatusAccepted, map[string]any{"jti": p.Jti, "delivered": s.Online(p.Aud)})
}

// waitingFor: commands for a device that it has no result for and that are still valid.
func (s *Server) waitingFor(kid string) []envelope.Envelope {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.dropOldCommands(now)
	var out []envelope.Envelope
	for _, c := range s.commands {
		if c.to == kid && c.result == nil && c.exp >= now.UnixMilli() {
			out = append(out, c.env)
			c.sent = true
		}
	}
	return out
}

// dropOldCommands forgets expired commands with no result, and results kept long enough (s.mu held).
func (s *Server) dropOldCommands(now time.Time) {
	for jti, c := range s.commands {
		if (c.result == nil && c.exp < now.UnixMilli()) || (c.result != nil && now.Sub(c.resultAt) > resultKeep) {
			delete(s.commands, jti)
		}
	}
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
	l.Until = now.Add(ttl).UnixMilli()
	v := s.leaseView(l, now)
	s.mu.Unlock()
	if changed {
		s.audit(r, kid, "took a lease", map[string]any{"project": id, "lease": name, "epoch": v.Epoch})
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
	if b.tokens < 1 {
		return false
	}
	b.tokens--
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
