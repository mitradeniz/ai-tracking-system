// Package server is the hub of AI Tracking System: it signs devices in, keeps the projects' events
// and documents, carries signed commands between devices and holds the lead lease. It has no
// business logic: it computes no board, reads no report and decides nothing for a project. It
// cannot write a command either: commands are signed by the device that sends them and checked by
// the computer that runs them (docs/cloud/protocol.md, docs/cloud/security.md).
package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/mitradeniz/ai-tracking-system/hub/envelope"
)

// Config of the hub.
type Config struct {
	// DataDir holds everything the hub keeps.
	DataDir string
	// HubID is who auth envelopes are for (the public host name, e.g. hub.example.com).
	HubID string
	// TrustProxy: take the client's address from X-Forwarded-For (only behind a reverse proxy you run).
	TrustProxy bool
	// HSTS: send Strict-Transport-Security (only when served over HTTPS).
	HSTS bool
	// SetupCode registers the first device; empty: one is made and written to DataDir/setup-code.
	SetupCode string
	// OpenLimit: requests anyone may make per address (register, sign in) in a burst; 30 a
	// minute come back. 0: 10.
	OpenLimit int
	// DeviceLimit: requests a signed-in device may make in a burst; ten times that a minute. 0: 60. How many events
	// it may send goes by it too.
	DeviceLimit int
	Version     string
	Logger      *log.Logger
	// Now is the clock (tests).
	Now func() time.Time
}

const (
	sessionTTL     = 12 * time.Hour
	challengeTTL   = time.Minute
	pairTTL        = 10 * time.Minute
	maxPending     = 20
	maxPendingFrom = 5 // per network: a person's own devices, with a key or two made anew
	maxSessions    = 20
	maxOpenBody    = 16 << 10 // of who is not signed in
	maxBody        = 1 << 20
	maxEventsBody  = 4 << 20
	maxDocBody     = 8 << 20
	maxEventBytes  = 128 << 10
	maxGrants      = 200
	maxGrantBytes  = 4 << 10
	maxDeviceName  = 80      // characters
	maxDeviceBytes = 4 << 10 // of each record that is kept with a device: its encryption key, its approval, its revocation
	maxEventsBatch = 500
	// eventsPer: events a device may send at once for each request it may make at once, 6,000 in all; half of them
	// come back each minute.
	eventsPer       = 100
	maxLeaseTTL     = 60 * time.Second
	resultKeep      = 10 * time.Minute
	keepAlive       = 25 * time.Second
	maxCommandQueue = 200      // from one device to another
	maxCommandBytes = 16 << 20 // of a device's commands and their results
	maxStreams      = 8        // of a device: the oldest ends for a new one
	// maxHeld is how much a device's requests and streams may hold in memory at a time: what it sends and what
	// it is sent.
	maxHeld = 64 << 20
	// copies: how often the hub has a body in its memory at once while it reads, checks and saves it, or an answer
	// while it writes it.
	copies = 4
	// A stream holds this much itself, for the events it sends just now, and what waits for it, up to maxWaiting.
	streamHeld = 512 << 10
	maxWaiting = 1 << 20
	streamPage = 64 << 10 // of events read at once for a stream, or one that is larger
	// A stream ends when a piece of it is not taken in this time. The devices take a silent connection for dead
	// after a minute too.
	streamPiece = 16 << 10
	streamStall = time.Minute
	// endGrace is how long an answer or a stream that is ended may still take to say so.
	endGrace = 2 * time.Second
)

type session struct {
	kid     string
	exp     time.Time
	network string // it was opened from
}

// request is one that a signed-in device makes now: it ends with its session, or when the device is revoked.
type request struct {
	session
	key  string // of its session
	rc   *http.ResponseController
	done chan struct{}
	// ended: nothing may be done for it any more (s.mu).
	ended bool
	held  int64 // what it keeps in memory (s.mu)

	answer             sync.Mutex
	answered, cutShort bool // its answer has begun; its reading was cut before that (answer)
}

// end cuts it off, also while it is still being sent or read (s.mu held).
func (q *request) end() {
	if q.ended {
		return
	}
	q.ended = true
	close(q.done)
	// Go breaks off whatever comes later on a connection whose reading was cut, of any device: it may not be used
	// again. With the answer begun nothing is left to read, and it is too late to say so.
	q.answer.Lock()
	if !q.answered {
		q.cutShort = true
		_ = q.rc.SetReadDeadline(time.Now())
	}
	q.answer.Unlock()
	_ = q.rc.SetWriteDeadline(time.Now().Add(endGrace))
}

// answerWriter closes the connection after the answer to a request that was cut short.
type answerWriter struct {
	http.ResponseWriter
	q *request
}

func (w *answerWriter) WriteHeader(status int) {
	w.q.answer.Lock()
	w.q.answered = true
	if w.q.cutShort {
		w.Header().Set("Connection", "close")
	}
	w.q.answer.Unlock()
	w.ResponseWriter.WriteHeader(status)
}

type requestKey struct{}

// requestOf: every handler behind "authed" has one.
func requestOf(r *http.Request) *request { return r.Context().Value(requestKey{}).(*request) }

// endRequests ends those that match, but not "own", the one that asks for it: it still gets its answer (s.mu held).
func (s *Server) endRequests(own *request, match func(*request) bool) {
	for q := range s.requests {
		if q != own && match(q) {
			q.end()
		}
	}
}

// holds counts what a request keeps in memory until it is answered: so many bytes, as often as they are there.
// Too much for its device: it is refused, and the device asks again. One alone always passes.
func (s *Server) holds(w http.ResponseWriter, r *http.Request, n int) bool {
	own, ok := r.Context().Value(requestKey{}).(*request)
	if !ok {
		return true // of who is not signed in: small, and few
	}
	n *= copies
	s.mu.Lock()
	var others int64
	for q := range s.requests {
		if q != own && q.kid == own.kid {
			others += q.held
		}
	}
	fits := others == 0 || others+own.held+int64(n) <= maxHeld
	if fits {
		own.held += int64(n)
	}
	s.mu.Unlock()
	if !fits {
		fail(w, http.StatusTooManyRequests, "too much at once")
	}
	return fits
}

type challenge struct {
	kid string
	exp time.Time
}

type command struct {
	jti      string
	nth      int64 // the later it came the larger
	from     string
	to       string
	exp      int64
	env      envelope.Envelope
	sent     bool
	result   *commandResult
	resultAt time.Time
	size     int
}

type commandResult struct {
	Jti  string `json:"jti"`
	From string `json:"from"`
	// Signed by the computer that did it, closed for the device that asked.
	Record envelope.Envelope `json:"record"`
	At     int64             `json:"at"`
}

// Lease is held by one device at a time (the lead: the manager and dispatch).
type Lease struct {
	Project string `json:"project"`
	Name    string `json:"name"`
	Holder  string `json:"holder,omitempty"`
	Until   int64  `json:"until,omitempty"`
	// Epoch goes up each time the holder changes.
	Epoch int64 `json:"epoch"`
	// Seekers: other devices that wanted it in the last minute, told to its holder.
	Seekers []string `json:"seekers,omitempty"`
	sought  map[string]time.Time
	ttl     time.Duration // as its holder asked last
}

// Server is the hub.
type Server struct {
	cfg   Config
	store *Store
	log   *log.Logger
	now   func() time.Time

	savingLeases sync.Mutex
	savingSeen   sync.Mutex
	later        sync.WaitGroup // what goes on after its request is answered
	// registering: one device after another, so that the setup code makes one owner, and the counts are right.
	registering sync.Mutex
	pendingFrom map[string]string // the network each waiting device registered from

	mu         sync.Mutex
	setupCode  string
	sessions   map[string]session // by SHA-256 of the token
	requests   map[*request]struct{}
	challenges map[string]challenge
	authSeen   *envelope.NonceCache
	cmdSeen    *envelope.NonceCache
	commands   map[string]*command
	leases     map[string]*Lease
	streams    map[string]map[*subscriber]struct{}
	opened     int64            // streams so far
	seen       map[string]int64 // when each device was there last, in milliseconds (seen.go)
	seenSaved  time.Time
	statuses   map[string]map[string]envelope.Envelope // how each computer is doing, by it and by whom it is for (status.go)
	joins      map[string]join                         // who wants into a vault, by the key it will sign with (vaults_http.go)
	posted     int64                                   // commands so far
	stall      time.Duration
	limits     *limiter
	unsaid     map[string]int // entries left out of the log, by device and action
}

// New opens the store and makes the setup code when no device is active yet.
func New(cfg Config) (*Server, error) {
	if cfg.HubID == "" {
		return nil, errors.New("HubID is required")
	}
	if cfg.Logger == nil {
		cfg.Logger = log.Default()
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	store, err := OpenStore(cfg.DataDir)
	if err != nil {
		return nil, err
	}
	s := &Server{
		cfg: cfg, store: store, log: cfg.Logger, now: cfg.Now,
		pendingFrom: map[string]string{},
		sessions:    map[string]session{}, requests: map[*request]struct{}{}, challenges: map[string]challenge{},
		authSeen: envelope.NewNonceCache(100_000), cmdSeen: envelope.NewNonceCache(100_000),
		commands: map[string]*command{}, leases: map[string]*Lease{}, streams: map[string]map[*subscriber]struct{}{},
		seen: map[string]int64{}, statuses: map[string]map[string]envelope.Envelope{}, joins: map[string]join{},
		limits: newLimiter(), unsaid: map[string]int{}, stall: streamStall,
	}
	store.SweepFiles(s.now())
	s.loadLeases()
	s.loadSeen()
	if store.CountActive() == 0 {
		s.setupCode = cfg.SetupCode
		if s.setupCode == "" {
			s.setupCode = newSetupCode()
		}
		if err := writeSecret(cfg.DataDir+"/setup-code", s.setupCode+"\n"); err != nil {
			return nil, err
		}
		s.log.Printf("no device yet: register the first one with the setup code in %s/setup-code", cfg.DataDir)
	}
	return s, nil
}

// Close waits for what still goes on and closes the store.
func (s *Server) Close() {
	s.later.Wait()
	s.SaveSeen()
	s.store.Close()
}

// Store gives tests the store.
func (s *Server) Store() *Store { return s.store }

// Handler is the HTTP API.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/health", s.health)
	mux.HandleFunc("POST /v1/devices", s.limited(s.register))
	mux.HandleFunc("POST /v1/auth/challenge", s.limited(s.challenge))
	mux.HandleFunc("POST /v1/auth/session", s.limited(s.login))
	mux.HandleFunc("DELETE /v1/auth/session", s.alsoVault(s.logout))
	mux.HandleFunc("GET /v1/devices", s.alsoVault(s.listDevices))
	mux.HandleFunc("POST /v1/devices/approve", s.authed(s.approve))
	mux.HandleFunc("POST /v1/devices/revoke", s.alsoVault(s.revoke))
	mux.HandleFunc("GET /v1/projects", s.authed(s.listProjects))
	mux.HandleFunc("PUT /v1/projects/{project}", s.authed(s.putProject))
	mux.HandleFunc("POST /v1/projects/remove", s.authed(s.removeProject))
	mux.HandleFunc("POST /v1/projects/{project}/events", s.authed(s.postEvents))
	mux.HandleFunc("GET /v1/projects/{project}/events", s.authed(s.getEvents))
	mux.HandleFunc("GET /v1/projects/{project}/docs/{name}", s.authed(s.getDoc))
	mux.HandleFunc("PUT /v1/projects/{project}/docs/{name}", s.authed(s.putDoc))
	mux.HandleFunc("GET /v1/projects/{project}/docs/{name}/history", s.authed(s.docHistory))
	mux.HandleFunc("PUT /v1/projects/{project}/files/{file}", s.authed(s.putFile))
	mux.HandleFunc("GET /v1/projects/{project}/files/{file}", s.authed(s.getFile))
	mux.HandleFunc("DELETE /v1/projects/{project}/files/{file}", s.authed(s.dropFile))
	mux.HandleFunc("GET /v1/projects/{project}/keys", s.authed(s.getKeys))
	mux.HandleFunc("POST /v1/projects/{project}/keys", s.authed(s.postKeys))
	mux.HandleFunc("GET /v1/projects/{project}/leases/{name}", s.authed(s.getLease))
	mux.HandleFunc("POST /v1/projects/{project}/leases/{name}", s.authed(s.takeLease))
	mux.HandleFunc("DELETE /v1/projects/{project}/leases/{name}", s.authed(s.dropLease))
	mux.HandleFunc("POST /v1/commands", s.alsoVault(s.postCommand))
	mux.HandleFunc("GET /v1/commands/{jti}", s.alsoVault(s.getCommand))
	mux.HandleFunc("POST /v1/commands/{jti}/result", s.alsoVault(s.postResult))
	mux.HandleFunc("PUT /v1/status", s.authed(s.putStatus))
	mux.HandleFunc("GET /v1/status", s.authed(s.getStatus))
	mux.HandleFunc("GET /v1/stream", s.alsoVault(s.stream))
	mux.HandleFunc("GET /v1/vaults", s.alsoVault(s.listVaults))
	mux.HandleFunc("POST /v1/vaults", s.authed(s.postRosters))
	mux.HandleFunc("GET /v1/vaults/joins", s.authed(s.getJoins))
	mux.HandleFunc("POST /v1/vaults/joins", s.alsoVault(s.postJoin))
	mux.HandleFunc("GET /v1/vaults/{vault}/rosters", s.alsoVault(s.getRosters))
	mux.HandleFunc("POST /v1/vaults/{vault}/rosters", s.authed(s.postRosters))
	mux.HandleFunc("GET /v1/vaults/{vault}/changes", s.alsoVault(s.getChanges))
	mux.HandleFunc("POST /v1/vaults/{vault}/changes", s.authed(s.postChange))
	mux.HandleFunc("GET /v1/vaults/{vault}/bodies/{ver}", s.alsoVault(s.getItem))
	mux.HandleFunc("POST /v1/vaults/{vault}/read", s.authed(s.readWithKit))
	mux.HandleFunc("POST /v1/vaults/{vault}/remove", s.authed(s.removeVault))
	return s.headers(mux)
}

// --- plumbing ------------------------------------------------------------------------------

func (s *Server) headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		h.Set("Cache-Control", "no-store")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		if s.cfg.HSTS {
			h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) clientIP(r *http.Request) string {
	if s.cfg.TrustProxy {
		if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
			parts := strings.Split(fwd, ",")
			return strings.TrimSpace(parts[len(parts)-1])
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// network is what counts as one address: in IPv6 the /48 that a single customer can have, with more addresses in it
// than all of IPv4 has.
func (s *Server) network(r *http.Request) string {
	ip := s.clientIP(r)
	a, err := netip.ParseAddr(ip)
	if err != nil {
		return ip
	}
	if a = a.Unmap(); a.Is4() {
		return a.String()
	}
	wide, err := a.WithZone("").Prefix(48)
	if err != nil {
		return ip
	}
	return wide.String()
}

// signedInFrom: whether a device of this hub is signed in from this network.
func (s *Server) signedInFrom(network string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, sess := range s.sessions {
		if sess.network == network && !s.now().After(sess.exp) {
			return true
		}
	}
	return false
}

// limited: endpoints anyone may call, limited per address.
func (s *Server) limited(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		burst, perMinute := 10.0, 30.0
		if s.cfg.OpenLimit > 0 {
			burst, perMinute = float64(s.cfg.OpenLimit), float64(3*s.cfg.OpenLimit)
		}
		if !s.limits.allow("ip:"+s.network(r), burst, perMinute, s.now()) {
			fail(w, http.StatusTooManyRequests, "too many requests")
			return
		}
		h(w, r)
	}
}

// authed: a session of an active device (Authorization: Bearer), limited per device. Not of a vault's service: what it
// may ask for is said one by one (alsoVault), so that nothing that comes later is open to it by itself.
func (s *Server) authed(h func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return s.alsoVault(func(w http.ResponseWriter, r *http.Request, kid string) {
		if d, ok := s.store.Device(kid); !ok || d.Kind == "vault" {
			fail(w, http.StatusForbidden, "not for a vault's service")
			return
		}
		h(w, r, kid)
	})
}

// alsoVault is authed, and lets a vault's service in too.
func (s *Server) alsoVault(h func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || token == "" {
			fail(w, http.StatusUnauthorized, "sign in first")
			return
		}
		sum := sha256.Sum256([]byte(token))
		key := string(sum[:])
		s.mu.Lock()
		sess, found := s.sessions[key]
		if found && s.now().After(sess.exp) {
			delete(s.sessions, key)
			found = false
		}
		q := &request{session: sess, key: key, rc: http.NewResponseController(w), done: make(chan struct{})}
		if found {
			s.requests[q] = struct{}{}
		}
		s.mu.Unlock()
		if !found {
			fail(w, http.StatusUnauthorized, "session expired")
			return
		}
		// Gone from the list before the connection serves another request.
		defer func() {
			s.mu.Lock()
			delete(s.requests, q)
			s.mu.Unlock()
		}()
		w = &answerWriter{w, q}
		r = r.WithContext(context.WithValue(r.Context(), requestKey{}, q))
		// Listed first, looked at then: a device revoked in between is noticed here, or its request ended there.
		if _, active := s.store.ActiveKey(sess.kid); !active {
			fail(w, http.StatusUnauthorized, "device not active")
			return
		}
		burst := s.deviceBurst()
		if !s.limits.allow("dev:"+sess.kid, burst, 10*burst, s.now()) {
			fail(w, http.StatusTooManyRequests, "too many requests")
			return
		}
		s.saw(sess.kid)
		h(w, r, sess.kid)
	}
}

// deviceBurst: how many requests a device may make at once. Ten times that come back each minute.
func (s *Server) deviceBurst() float64 {
	if s.cfg.DeviceLimit > 0 {
		return float64(s.cfg.DeviceLimit)
	}
	return 60
}

func (s *Server) readBody(w http.ResponseWriter, r *http.Request, max int64, into any) bool {
	size := r.ContentLength
	if size < 0 || size > max {
		size = max
	}
	if !s.holds(w, r, int(size)) {
		return false
	}
	gos := w // Go's own, which MaxBytesReader tells that the request is too large
	if a, ok := w.(*answerWriter); ok {
		gos = a.ResponseWriter
	}
	r.Body = http.MaxBytesReader(gos, r.Body, max)
	raw, err := readAll(r.Body, min(r.ContentLength, max+1))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			fail(w, http.StatusRequestEntityTooLarge, "request too large")
		} else {
			fail(w, http.StatusBadRequest, "could not read the request")
		}
		return false
	}
	// JSON is UTF-8. In what is not, each wrong byte becomes three, in ever larger copies: more than is counted.
	if !utf8.Valid(raw) || json.Unmarshal(raw, into) != nil {
		fail(w, http.StatusBadRequest, "not valid JSON")
		return false
	}
	return true
}

// The lists that devices send. They are read entry by entry, as encoding/json makes room for all entries of a list
// before anybody can count them, and a short entry takes many times its length.
type (
	eventList []NewEvent
	grantList []envelope.Envelope
)

func (l *eventList) UnmarshalJSON(raw []byte) error {
	return readList(raw, (*[]NewEvent)(l), maxEventsBatch)
}

func (l *grantList) UnmarshalJSON(raw []byte) error {
	return readList(raw, (*[]envelope.Envelope)(l), maxGrants)
}

var errNoList = errors.New("not one list of objects")

// readList stops at the first entry that is no object, and at one more than "most": the caller sees that there are
// too many, and the rest is not looked at. A second list of the same name in a request is not read at all.
func readList[T any](raw []byte, into *[]T, most int) error {
	if *into != nil {
		return errNoList
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	switch t, err := dec.Token(); {
	case err != nil:
		return err
	case t == nil: // null: none
		return nil
	case t != json.Delim('['):
		return errNoList
	}
	*into = []T{}
	for len(*into) <= most && dec.More() {
		var entry *T
		if err := dec.Decode(&entry); err != nil {
			return err
		}
		if entry == nil { // null
			return errNoList
		}
		*into = append(*into, *entry)
	}
	return nil
}

// readAll is io.ReadAll for a body that says how long it is (more than 0): read into its place, not into ever
// larger ones.
func readAll(body io.Reader, size int64) ([]byte, error) {
	if size <= 0 {
		return io.ReadAll(body)
	}
	raw := make([]byte, size)
	n, err := io.ReadFull(body, raw)
	return raw[:n], err
}

func send(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

// sendList is send for a list that grows with what the devices gave the hub: it counts, as what they send does.
func (s *Server) sendList(w http.ResponseWriter, r *http.Request, name string, list any) {
	raw, err := json.Marshal(map[string]any{name: list})
	if err != nil {
		fail(w, http.StatusInternalServerError, "could not read")
		return
	}
	if s.holds(w, r, len(raw)) {
		send(w, http.StatusOK, json.RawMessage(raw))
	}
}

func fail(w http.ResponseWriter, status int, message string) {
	send(w, status, map[string]string{"error": message})
}

func newToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// newSetupCode: 12 characters without look-alikes.
func newSetupCode() string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	for i := range b {
		b[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(b)
}

// The longest text an audit entry holds in one field.
const maxAuditText = 200

func (s *Server) entry(r *http.Request, kid, action string, extra map[string]any) map[string]any {
	entry := map[string]any{"at": s.now().UnixMilli(), "action": action, "ip": s.clientIP(r)}
	// Not checked yet when a sign-in is refused: only what can be a device's id is written down.
	if envelope.IsDeviceID(kid) {
		entry["kid"] = kid
	}
	for k, v := range extra {
		entry[k] = v
	}
	for k, v := range entry {
		if text, ok := v.(string); ok && len(text) > maxAuditText {
			entry[k] = strings.ToValidUTF8(text[:maxAuditText], "") + "…"
		}
	}
	return entry
}

// audit: what a device of this hub did.
func (s *Server) audit(r *http.Request, kid, action string, extra map[string]any) {
	s.store.Audit(s.entry(r, kid, action, extra))
}

// Of what a device may do over and over the log takes this much of each kind: so many entries at once, and so many a
// minute after that.
const (
	auditBurst     = 30
	auditPerMinute = 1
)

// auditOften is audit for that. An entry says how many were left out before it ("more"): however busy a device is,
// what it and the others did before stays in the log for days.
func (s *Server) auditOften(r *http.Request, kid, action string, extra map[string]any) {
	key := kid + " " + action
	fits := s.limits.allow("log:"+key, auditBurst, auditPerMinute, s.now())
	s.mu.Lock()
	if !fits {
		s.unsaid[key]++
		s.mu.Unlock()
		return
	}
	more := s.unsaid[key]
	delete(s.unsaid, key)
	s.mu.Unlock()
	entry := s.entry(r, kid, action, extra)
	if more > 0 {
		entry["more"] = more
	}
	s.store.Audit(entry)
}

// auditOpening: what anybody can do, as often as the limits let them.
func (s *Server) auditOpening(r *http.Request, kid, action string, extra map[string]any) {
	s.store.AuditOpening(s.entry(r, kid, action, extra))
}

// --- health --------------------------------------------------------------------------------

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	send(w, http.StatusOK, map[string]any{"ok": true, "hub": s.cfg.HubID, "version": s.cfg.Version})
}

// --- devices and sessions ------------------------------------------------------------------

type registerRequest struct {
	Name      string       `json:"name"`
	Kind      string       `json:"kind"`
	JWK       envelope.JWK `json:"jwk"`
	Strong    bool         `json:"strong"`
	SetupCode string       `json:"setupCode"`
	// Enc: "this is my encryption key", signed with the key it registers.
	Enc envelope.Envelope `json:"enc"`
}

// kinds of devices. "vault" is the vault's service on a Mac (docs/cloud/vault.md): it signs in and sends commands, and has
// no part in anything else but its vault (server.authed).
var kinds = map[string]bool{"node": true, "app": true, "browser": true, "vault": true}

// register: a new device gives its public key. With the setup code (no device yet) it is the
// owner and active at once; otherwise it waits until an active device approves it.
func (s *Server) register(w http.ResponseWriter, r *http.Request) {
	var req registerRequest
	if !s.readBody(w, r, maxOpenBody, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || utf8.RuneCountInString(req.Name) > maxDeviceName || !kinds[req.Kind] {
		fail(w, http.StatusBadRequest, `"name" (up to 80 characters) and "kind" (node, app, browser or vault) are required`)
		return
	}
	if req.Kind == "vault" && req.Strong {
		fail(w, http.StatusBadRequest, "a vault's service has no key that asks for the person")
		return
	}
	kid, err := envelope.DeviceID(req.JWK)
	if err != nil {
		fail(w, http.StatusBadRequest, "jwk is not a P-256 public key")
		return
	}
	now := s.now()
	var enc struct {
		Enc envelope.JWK `json:"enc"`
	}
	if body, err := envelope.VerifyRecord(req.Enc, req.JWK, envelope.RecordEnc, now); err != nil || len(req.Enc.Payload) > maxDeviceBytes || json.Unmarshal(body, &enc) != nil || !enc.Enc.Valid() {
		fail(w, http.StatusBadRequest, "enc is not this device's signed encryption key")
		return
	}
	s.registering.Lock()
	defer s.registering.Unlock()
	s.store.DropExpiredPending(now.UnixMilli())
	if d, ok := s.store.Device(kid); ok {
		switch d.State {
		case Active:
			send(w, http.StatusOK, map[string]any{"kid": kid, "state": Active})
		case Revoked:
			fail(w, http.StatusForbidden, "this key was revoked: make a new one")
		default:
			send(w, http.StatusOK, map[string]any{"kid": kid, "state": Pending, "pairUntil": d.PairUntil})
		}
		return
	}
	s.mu.Lock()
	setup := s.setupCode
	s.mu.Unlock()
	if req.SetupCode != "" {
		if setup == "" || subtle.ConstantTimeCompare([]byte(req.SetupCode), []byte(setup)) != 1 {
			s.auditOpening(r, kid, "setup code refused", nil)
			fail(w, http.StatusForbidden, "wrong or used setup code")
			return
		}
		// The code stays: nobody could approve the next device.
		if !(Device{Kind: req.Kind, Strong: req.Strong}).ChangesDevices() {
			fail(w, http.StatusConflict, "the first device has to be a computer: register this one without the code and approve it from there")
			return
		}
		d := Device{Kid: kid, Name: req.Name, Kind: req.Kind, JWK: req.JWK, Enc: &req.Enc, Strong: req.Strong, State: Active, Owner: true, CreatedAt: now.UnixMilli(), ApprovedAt: now.UnixMilli(), ApprovedBy: "setup-code"}
		if err := s.store.PutDevice(d); err != nil {
			fail(w, http.StatusInternalServerError, "could not save")
			return
		}
		s.mu.Lock()
		s.setupCode = ""
		s.mu.Unlock()
		removeSecret(s.cfg.DataDir + "/setup-code")
		s.audit(r, kid, "registered with the setup code", map[string]any{"name": req.Name, "kind": req.Kind})
		send(w, http.StatusCreated, map[string]any{"kid": kid, "state": Active})
		return
	}
	pending, from := 0, map[string]string{}
	here, where := 0, s.network(r)
	for _, d := range s.store.Devices() {
		if d.State == Pending {
			pending++
			from[d.Kid] = s.pendingFrom[d.Kid]
			if from[d.Kid] == where {
				here++
			}
		}
	}
	s.pendingFrom = from
	// Strangers can take all the places. A new device is mostly where another one of the person's is already: there
	// it finds one all the same.
	if here >= maxPendingFrom || (pending >= maxPending && !s.signedInFrom(where)) {
		fail(w, http.StatusTooManyRequests, "too many devices wait for approval")
		return
	}
	d := Device{Kid: kid, Name: req.Name, Kind: req.Kind, JWK: req.JWK, Enc: &req.Enc, Strong: req.Strong, State: Pending, CreatedAt: now.UnixMilli(), PairUntil: now.Add(pairTTL).UnixMilli()}
	if err := s.store.PutDevice(d); err != nil {
		fail(w, http.StatusInternalServerError, "could not save")
		return
	}
	s.pendingFrom[kid] = where
	s.auditOpening(r, kid, "registered, waits for approval", map[string]any{"name": req.Name, "kind": req.Kind})
	send(w, http.StatusAccepted, map[string]any{"kid": kid, "state": Pending, "pairUntil": d.PairUntil})
}

func (s *Server) challenge(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kid string `json:"kid"`
	}
	if !s.readBody(w, r, maxOpenBody, &req) {
		return
	}
	if _, ok := s.store.ActiveKey(req.Kid); !ok {
		fail(w, http.StatusForbidden, "not an active device")
		return
	}
	c := newToken()
	exp := s.now().Add(challengeTTL)
	s.mu.Lock()
	for k, v := range s.challenges {
		if s.now().After(v.exp) {
			delete(s.challenges, k)
		}
	}
	s.challenges[c] = challenge{kid: req.Kid, exp: exp}
	s.mu.Unlock()
	send(w, http.StatusOK, map[string]any{"challenge": c, "exp": exp.UnixMilli(), "hub": s.cfg.HubID})
}

// login: an auth envelope for this hub, signed by the device, carrying a challenge it was given.
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Envelope envelope.Envelope `json:"envelope"`
	}
	if !s.readBody(w, r, maxOpenBody, &req) {
		return
	}
	p, err := envelope.Verify(req.Envelope, s.store.ActiveKey, envelope.Options{Aud: s.cfg.HubID, Types: []string{envelope.TypeAuth}, Now: s.now(), Seen: s.authSeen})
	if err != nil {
		s.auditOpening(r, req.Envelope.Kid, "sign-in refused", map[string]any{"why": err.Error()})
		fail(w, http.StatusUnauthorized, err.Error())
		return
	}
	var body struct {
		Challenge string `json:"challenge"`
	}
	_ = json.Unmarshal(p.Body, &body)
	s.mu.Lock()
	c, ok := s.challenges[body.Challenge]
	if ok {
		delete(s.challenges, body.Challenge)
	}
	s.mu.Unlock()
	if !ok || c.kid != req.Envelope.Kid || s.now().After(c.exp) {
		fail(w, http.StatusUnauthorized, "unknown or expired challenge")
		return
	}
	s.store.SweepFiles(s.now())
	token := newToken()
	sum := sha256.Sum256([]byte(token))
	exp := s.now().Add(sessionTTL)
	s.mu.Lock()
	s.sessions[string(sum[:])] = session{kid: c.kid, exp: exp, network: s.network(r)}
	s.trimSessions(c.kid)
	s.mu.Unlock()
	s.auditOften(r, c.kid, "signed in", nil)
	send(w, http.StatusOK, map[string]any{"token": token, "exp": exp.UnixMilli(), "kid": c.kid})
}

// endSession ends a session with its streams and what else goes on in it (s.mu held).
func (s *Server) endSession(key string, own *request) {
	delete(s.sessions, key)
	s.endRequests(own, func(q *request) bool { return q.key == key })
}

// trimSessions keeps a device's newest sessions (s.mu held).
func (s *Server) trimSessions(kid string) {
	type entry struct {
		key string
		exp time.Time
	}
	var mine []entry
	for k, v := range s.sessions {
		if v.kid == kid {
			mine = append(mine, entry{k, v.exp})
		}
	}
	for len(mine) > maxSessions {
		oldest := 0
		for i := range mine {
			if mine[i].exp.Before(mine[oldest].exp) {
				oldest = i
			}
		}
		s.endSession(mine[oldest].key, nil)
		mine = append(mine[:oldest], mine[oldest+1:]...)
	}
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request, _ string) {
	q := requestOf(r)
	s.mu.Lock()
	s.endSession(q.key, q)
	s.mu.Unlock()
	send(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) listDevices(w http.ResponseWriter, r *http.Request, _ string) {
	s.sendList(w, r, "devices", s.listedDevices())
}

type trustBody struct {
	Device struct {
		Kid    string       `json:"kid"`
		Name   string       `json:"name"`
		Kind   string       `json:"kind"`
		JWK    envelope.JWK `json:"jwk"`
		Strong bool         `json:"strong"`
	} `json:"device"`
}

// mayChange: whether this device may approve or revoke others; if not, it is told so, and it is written
// down: a phone that tries may be in the wrong hands.
func (s *Server) mayChange(w http.ResponseWriter, r *http.Request, kid, what string) bool {
	if d, ok := s.store.Device(kid); ok && d.ChangesDevices() {
		return true
	}
	s.auditOften(r, kid, what+" refused: not a computer, and its key does not ask for the person", nil)
	fail(w, http.StatusForbidden, "only a computer, or a key that asks for the person (Face ID, fingerprint), can approve or revoke other devices, or remove a project")
	return false
}

// approve: an active device signs a device.trust envelope for a pending one (after comparing the code).
func (s *Server) approve(w http.ResponseWriter, r *http.Request, kid string) {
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
	if !s.mayChange(w, r, kid, "approval") {
		return
	}
	if len(req.Envelope.Payload) > maxDeviceBytes {
		fail(w, http.StatusBadRequest, "the approval is too large")
		return
	}
	p, err := envelope.Verify(req.Envelope, s.store.ActiveKey, envelope.Options{Aud: "*", Types: []string{envelope.TypeTrust}, Now: s.now(), AllowBroadcast: true, Seen: s.cmdSeen})
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	var body trustBody
	if err := json.Unmarshal(p.Body, &body); err != nil {
		fail(w, http.StatusBadRequest, "malformed device")
		return
	}
	name := strings.TrimSpace(body.Device.Name)
	if name == "" {
		name = "device"
	}
	if utf8.RuneCountInString(name) > maxDeviceName {
		fail(w, http.StatusBadRequest, "the name has more than 80 characters")
		return
	}
	now := s.now().UnixMilli()
	d, err := s.store.UpdateDevice(body.Device.Kid, kid, func(d *Device) error {
		if d.State != Pending {
			return errors.New("not waiting for approval")
		}
		if d.PairUntil < now {
			return errors.New("its pairing expired: register it again")
		}
		if d.JWK != body.Device.JWK || d.Kind != body.Device.Kind || d.Strong != body.Device.Strong {
			return errors.New("the signed key, kind or strength is not the one that registered")
		}
		d.State = Active
		d.Name = name
		d.ApprovedAt = now
		d.ApprovedBy = kid
		env := req.Envelope
		d.Approval = &env
		d.PairUntil = 0
		return nil
	})
	if errors.Is(err, ErrFull) {
		fail(w, http.StatusInsufficientStorage, "too many devices are in: take out those that are not used any more, or that you do not know")
		return
	}
	if err != nil {
		status := http.StatusConflict
		if errors.Is(err, errNotFound) {
			status = http.StatusNotFound
		} else if errors.Is(err, errInactive) {
			status = http.StatusUnauthorized
		}
		fail(w, status, err.Error())
		return
	}
	s.audit(r, kid, "approved a device", map[string]any{"device": d.Kid, "name": d.Name, "kind": d.Kind})
	s.broadcast("", event{name: "device", data: map[string]any{"kid": d.Kid, "state": Active, "envelope": req.Envelope}})
	send(w, http.StatusOK, map[string]any{"device": d})
}

// revoke: an active device signs a device.revoke envelope; about itself it always may. With the device go those
// it let in. The last device that can approve others cannot be revoked, nor the last active one.
func (s *Server) revoke(w http.ResponseWriter, r *http.Request, kid string) {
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
	if len(req.Envelope.Payload) > maxDeviceBytes {
		fail(w, http.StatusBadRequest, "the revocation is too large")
		return
	}
	p, err := envelope.Verify(req.Envelope, s.store.ActiveKey, envelope.Options{Aud: "*", Types: []string{envelope.TypeRevoke}, Now: s.now(), AllowBroadcast: true, Seen: s.cmdSeen})
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	var body struct {
		Kid string `json:"kid"`
	}
	if err := json.Unmarshal(p.Body, &body); err != nil {
		fail(w, http.StatusBadRequest, "malformed revocation")
		return
	}
	if body.Kid != kid && !s.mayChange(w, r, kid, "revocation") {
		return
	}
	taken, err := s.store.Revoke(body.Kid, kid, req.Envelope, s.now().UnixMilli())
	again := errors.Is(err, errAlready)
	switch {
	case again: // the others are told, as each keeps its own list, and nobody goes
		taken = []string{}
	case errors.Is(err, errNotFound):
		fail(w, http.StatusNotFound, "unknown device")
		return
	case errors.Is(err, errInactive):
		fail(w, http.StatusUnauthorized, err.Error())
		return
	case errors.Is(err, errLastActive), errors.Is(err, errLastToChange):
		fail(w, http.StatusConflict, err.Error())
		return
	case err != nil:
		fail(w, http.StatusInternalServerError, "could not save")
		return
	}
	// Their sessions and streams end now, and what they have begun; their commands go to nobody any more.
	gone := map[string]bool{body.Kid: true}
	for _, k := range taken {
		gone[k] = true
	}
	s.mu.Lock()
	for k, v := range s.sessions {
		if gone[v.kid] {
			delete(s.sessions, k)
		}
	}
	s.endRequests(requestOf(r), func(q *request) bool { return gone[q.kid] })
	s.dropCommandsOf(gone)
	s.dropStatusesOf(gone)
	s.mu.Unlock()
	// The others hear of it before anything else is written.
	for k := range gone {
		s.broadcast("", event{name: "device", data: map[string]any{"kid": k, "state": Revoked, "envelope": req.Envelope}})
	}
	// Keys given to them are of no more use to anybody; the others make new ones when they see this.
	if len(taken) > 0 {
		s.later.Go(func() {
			if err := s.store.DropGrantsTo(taken...); err != nil {
				s.log.Printf("could not drop the keys given to a revoked device: %v", err)
			}
		})
	}
	if again {
		s.auditOften(r, kid, "revoked a device that was out already", map[string]any{"device": body.Kid})
	} else {
		s.audit(r, kid, "revoked a device", map[string]any{"device": body.Kid})
	}
	for k := range gone {
		if k != body.Kid {
			s.audit(r, kid, "revoked with the device that let it in", map[string]any{"device": k, "with": body.Kid})
		}
	}
	send(w, http.StatusOK, map[string]any{"kid": body.Kid, "state": Revoked, "revoked": taken})
}

// --- projects, events, documents -----------------------------------------------------------

func (s *Server) listProjects(w http.ResponseWriter, r *http.Request, _ string) {
	s.sendList(w, r, "projects", s.store.Projects())
}

func (s *Server) projectOf(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("project")
	if !projectPattern.MatchString(id) {
		fail(w, http.StatusBadRequest, "bad project id")
		return "", false
	}
	return id, true
}

func (s *Server) putProject(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.projectOf(w, r)
	if !ok {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !s.readBody(w, r, maxBody, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 200 {
		fail(w, http.StatusBadRequest, `"name" is required (up to 200 characters)`)
		return
	}
	p, created, err := s.store.PutProject(id, name, kid, s.now().UnixMilli())
	if errors.Is(err, errInactive) {
		fail(w, http.StatusUnauthorized, err.Error())
		return
	}
	if errors.Is(err, ErrFull) {
		fail(w, http.StatusInsufficientStorage, "too many projects")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "could not save")
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
		s.audit(r, kid, "created a project", map[string]any{"project": id})
	}
	send(w, status, map[string]any{"project": p})
}

// removeProject deletes a project that no computer shares any more. As with taking a device out, a session is not
// enough: it is signed for this alone, by a computer or a key that asks for the person, and for this hub.
func (s *Server) removeProject(w http.ResponseWriter, r *http.Request, kid string) {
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
	if !s.mayChange(w, r, kid, "removal of a project") {
		return
	}
	p, err := envelope.Verify(req.Envelope, s.store.ActiveKey, envelope.Options{Aud: s.cfg.HubID, Types: []string{envelope.TypeRemove}, Now: s.now(), Seen: s.cmdSeen})
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	var body struct {
		Project string `json:"project"`
	}
	if err := json.Unmarshal(p.Body, &body); err != nil {
		fail(w, http.StatusBadRequest, "malformed removal")
		return
	}
	id := body.Project
	shared := func(by []string) {
		s.auditOften(r, kid, "removal of a project refused: it is still shared", map[string]any{"project": id})
		send(w, http.StatusConflict, map[string]any{"error": "a computer still shares this project", "computers": by})
	}
	if by := s.managerOf(id); by != "" && by != kid {
		shared([]string{by})
		return
	}
	by, left, err := s.store.RemoveProject(id, kid)
	switch {
	case errors.Is(err, errShared):
		shared(by)
		return
	case errors.Is(err, errNotFound):
		fail(w, http.StatusNotFound, "unknown project")
		return
	case errors.Is(err, errInactive):
		fail(w, http.StatusUnauthorized, err.Error())
		return
	case err != nil:
		fail(w, http.StatusInternalServerError, "could not save")
		return
	}
	if left != nil {
		s.log.Printf("project %s is removed, but not all of its files could be deleted: %v", id, left)
	}
	s.audit(r, kid, "removed a project", map[string]any{"project": id})
	s.broadcast("", event{name: "project", data: map[string]any{"project": id, "state": "removed"}})
	send(w, http.StatusOK, map[string]any{"project": id, "state": "removed"})
}

// managerOf: the device that is in and holds a project's lead lease now; "" when nobody does.
func (s *Server) managerOf(id string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	l := s.leases[id+"/lead"]
	if l == nil || l.Holder == "" || l.Until < s.now().UnixMilli() {
		return ""
	}
	if _, in := s.store.ActiveKey(l.Holder); !in {
		return ""
	}
	return l.Holder
}

func (s *Server) postEvents(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.projectOf(w, r)
	if !ok {
		return
	}
	var req struct {
		Events eventList `json:"events"`
	}
	if !s.readBody(w, r, maxEventsBody, &req) {
		return
	}
	if len(req.Events) == 0 || len(req.Events) > maxEventsBatch {
		fail(w, http.StatusBadRequest, fmt.Sprintf("send 1 to %d events", maxEventsBatch))
		return
	}
	// Before their signatures are checked: that is most of the work.
	if burst := max(eventsPer*s.deviceBurst(), maxEventsBatch); !s.limits.take("events:"+kid, float64(len(req.Events)), burst, burst/2, s.now()) {
		fail(w, http.StatusTooManyRequests, "too many events: send the rest later")
		return
	}
	jwk, _ := s.store.ActiveKey(kid)
	for _, e := range req.Events {
		raw := bytes.TrimSpace(e.Event)
		if e.Oid == "" || len(e.Oid) > 128 || len(raw) > maxEventBytes || !envelope.VerifySealed(raw, kid, jwk, id, "event:"+e.Oid) {
			fail(w, http.StatusBadRequest, "each event needs an oid (up to 128 characters) and content closed and signed by this device for it (up to 128 KB)")
			return
		}
	}
	added, last, err := s.store.AppendEvents(id, kid, req.Events, s.now().UnixMilli())
	if errors.Is(err, errInactive) {
		fail(w, http.StatusUnauthorized, err.Error())
		return
	}
	if errors.Is(err, errNotFound) {
		fail(w, http.StatusNotFound, "unknown project")
		return
	}
	if errors.Is(err, ErrFull) {
		fail(w, http.StatusInsufficientStorage, "no room for more events")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "could not save")
		return
	}
	if len(added) > 0 {
		s.moreEvents(id)
	}
	send(w, http.StatusOK, map[string]any{"accepted": len(added), "last": last})
}

func intParam(r *http.Request, name string, def, min, max int64) int64 {
	v, err := strconv.ParseInt(r.URL.Query().Get(name), 10, 64)
	if err != nil {
		return def
	}
	if v < min {
		return min
	}
	if v > max {
		return max
	}
	return v
}

func (s *Server) getEvents(w http.ResponseWriter, r *http.Request, _ string) {
	id, ok := s.projectOf(w, r)
	if !ok {
		return
	}
	after := intParam(r, "after", 0, 0, 1<<62)
	limit := intParam(r, "limit", 1000, 1, 5000)
	recs, last, err := s.store.EventsAfter(id, after, int(limit))
	if errors.Is(err, errNotFound) {
		fail(w, http.StatusNotFound, "unknown project")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "could not read")
		return
	}
	size := 0
	for _, rec := range recs {
		size += len(rec.Event)
	}
	if !s.holds(w, r, size) {
		return
	}
	send(w, http.StatusOK, map[string]any{"events": recs, "last": last})
}

func (s *Server) docOf(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	id, ok := s.projectOf(w, r)
	if !ok {
		return "", "", false
	}
	name := r.PathValue("name")
	if !docPattern.MatchString(name) {
		fail(w, http.StatusBadRequest, "bad document name")
		return "", "", false
	}
	return id, name, true
}

func (s *Server) getDoc(w http.ResponseWriter, r *http.Request, _ string) {
	id, name, ok := s.docOf(w, r)
	if !ok {
		return
	}
	rev, err := s.store.Doc(id, name, intParam(r, "rev", 0, 0, 1<<62))
	if errors.Is(err, errNotFound) {
		fail(w, http.StatusNotFound, "unknown project or revision")
		return
	}
	if err != nil {
		fail(w, http.StatusInternalServerError, "could not read")
		return
	}
	if !s.holds(w, r, len(rev.Body)) {
		return
	}
	send(w, http.StatusOK, rev)
}

func (s *Server) putDoc(w http.ResponseWriter, r *http.Request, kid string) {
	id, name, ok := s.docOf(w, r)
	if !ok {
		return
	}
	// The computers write them, and the phones take them from nobody else.
	if !s.computer(kid) {
		fail(w, http.StatusForbidden, "only a computer writes documents")
		return
	}
	var req struct {
		Base int64           `json:"base"`
		Body json.RawMessage `json:"body"`
	}
	if !s.readBody(w, r, maxDocBody, &req) {
		return
	}
	body := bytes.TrimSpace(req.Body)
	// With its key, not only with a session: what is there stays until the device itself signed the next.
	if jwk, _ := s.store.ActiveKey(kid); !envelope.VerifySealed(body, kid, jwk, id, "doc:"+name) {
		fail(w, http.StatusBadRequest, `"body" must be content closed and signed by this device for this document`)
		return
	}
	rev, err := s.store.PutDoc(id, name, req.Base, body, kid, s.now().UnixMilli())
	switch {
	case errors.Is(err, ErrConflict):
		send(w, http.StatusConflict, map[string]any{"error": "changed since that revision", "rev": rev.Rev})
		return
	case errors.Is(err, errInactive):
		fail(w, http.StatusUnauthorized, err.Error())
		return
	case errors.Is(err, errNotFound):
		fail(w, http.StatusNotFound, "unknown project")
		return
	case errors.Is(err, errAgain):
		fail(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, ErrFull):
		fail(w, http.StatusInsufficientStorage, "no room for that document")
		return
	case err != nil:
		fail(w, http.StatusInternalServerError, "could not save")
		return
	}
	s.broadcast(id, event{name: "doc", data: map[string]any{"project": id, "name": name, "rev": rev.Rev, "at": rev.At, "by": rev.By}})
	send(w, http.StatusOK, map[string]any{"rev": rev.Rev, "at": rev.At})
}

// computer tells whether a device is one: that is what the device that let it in signed.
func (s *Server) computer(kid string) bool {
	d, ok := s.store.Device(kid)
	return ok && d.State == Active && d.Kind == "node"
}

// postKeys: a device gives the key of its content in a project to other devices, each closed for one.
func (s *Server) postKeys(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.projectOf(w, r)
	if !ok {
		return
	}
	var req struct {
		Grants grantList `json:"grants"`
	}
	if !s.readBody(w, r, maxBody, &req) {
		return
	}
	if len(req.Grants) == 0 || len(req.Grants) > maxGrants {
		fail(w, http.StatusBadRequest, fmt.Sprintf("send 1 to %d grants", maxGrants))
		return
	}
	jwk, ok := s.store.ActiveKey(kid)
	if !ok {
		fail(w, http.StatusUnauthorized, "not an active device")
		return
	}
	now := s.now()
	grants := make([]Grant, 0, len(req.Grants))
	for _, e := range req.Grants {
		var body struct {
			Project string          `json:"project"`
			Key     string          `json:"key"`
			To      string          `json:"to"`
			Box     json.RawMessage `json:"box"`
		}
		raw, err := envelope.VerifyRecord(e, jwk, envelope.RecordGrant, now)
		if err != nil || json.Unmarshal(raw, &body) != nil || body.Project != id || body.Key == "" || len(body.Key) > 64 || len(e.Payload) > maxGrantBytes {
			fail(w, http.StatusBadRequest, "a grant is not one for this project signed by this device")
			return
		}
		if to, ok := s.store.Device(body.To); !ok || to.State != Active {
			fail(w, http.StatusNotFound, "a grant is for a device that is not active")
			return
		} else if to.Kind == "vault" {
			fail(w, http.StatusForbidden, "a vault's service gets no keys to projects")
			return
		}
		grants = append(grants, Grant{From: kid, To: body.To, Key: body.Key, At: now.UnixMilli(), Record: e})
	}
	if err := s.store.PutGrants(id, grants); err != nil {
		if errors.Is(err, errNotFound) {
			fail(w, http.StatusNotFound, "unknown project")
			return
		}
		if errors.Is(err, errInactive) {
			fail(w, http.StatusUnauthorized, err.Error())
			return
		}
		if errors.Is(err, ErrFull) {
			fail(w, http.StatusInsufficientStorage, "this device gave too many keys")
			return
		}
		fail(w, http.StatusInternalServerError, "could not save")
		return
	}
	for _, g := range grants {
		s.to(g.To, event{name: "key", data: map[string]any{"project": id, "from": g.From, "key": g.Key}})
	}
	send(w, http.StatusOK, map[string]any{"saved": len(grants)})
}

// getKeys: the grants for this device; with ?given=1, whom this device gave which key (without the grants).
func (s *Server) getKeys(w http.ResponseWriter, r *http.Request, kid string) {
	id, ok := s.projectOf(w, r)
	if !ok {
		return
	}
	given := r.URL.Query().Get("given") == "1"
	grants, err := s.store.Grants(id, func(g Grant) bool { return (given && g.From == kid) || (!given && g.To == kid) })
	if err != nil {
		fail(w, http.StatusNotFound, "unknown project")
		return
	}
	if given {
		list := make([]map[string]any, 0, len(grants))
		for _, g := range grants {
			list = append(list, map[string]any{"to": g.To, "key": g.Key})
		}
		s.sendList(w, r, "given", list)
		return
	}
	records := make([]envelope.Envelope, 0, len(grants))
	for _, g := range grants {
		records = append(records, g.Record)
	}
	s.sendList(w, r, "grants", records)
}

func (s *Server) docHistory(w http.ResponseWriter, r *http.Request, _ string) {
	id, name, ok := s.docOf(w, r)
	if !ok {
		return
	}
	revs, err := s.store.History(id, name, int(intParam(r, "limit", 50, 1, 1000)))
	if errors.Is(err, errNotFound) {
		fail(w, http.StatusNotFound, "unknown project")
		return
	}
	s.sendList(w, r, "revisions", revs)
}
