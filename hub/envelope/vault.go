package envelope

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"
)

// The vault's stored format (docs/cloud/vault.md): who is in it (rosters), what happened (changes), the items
// (bodies) and who wants in (joins). It matches packages/core/src/vault-shape.ts and vault.ts, rule by rule and in the
// same order; all are tested against protocol/vectors/vault.json. The hub opens nothing of it: it checks who signed what,
// and whom something is closed for.

// Types of record and of envelope for the vault.
const (
	RecordRoster = "vault.roster"
	RecordChange = "vault.change"
	RecordJoin   = "vault.join"

	TypeVaultRelease = "vault.release" // for the vault's service, not for the hub
	TypeVaultFill    = "vault.fill"    // the same, for a form in the Mac's browser
	TypeVaultUnlock  = "vault.unlock"  // the same
	TypeVaultRead    = "vault.read"
	TypeVaultRemove  = "vault.remove"
)

// The roles of a vault's members.
const (
	RolePhone   = "phone"
	RoleKit     = "kit"
	RoleService = "service"
)

const (
	maxMembers      = 8
	maxPhones       = 5
	maxServices     = 2
	maxGone         = 32
	maxChangeItems  = 200
	maxOver         = 8
	maxSeen         = 40
	maxParts        = 8
	maxScopeCount   = 20
	maxScopeSeconds = 900
	// MaxVaultText is the longest text of an item.
	MaxVaultText = 32 << 10
)

// Why something of a vault does not count (VaultProblem in vault.ts says what each is for).
var (
	ErrVaultMalformed = errors.New("malformed")
	ErrVaultRoster    = errors.New("roster")
	ErrVaultSigner    = errors.New("signer")
	ErrVaultSignature = errors.New("signature")
	ErrVaultLate      = errors.New("late")
	ErrVaultOrder     = errors.New("order")
	ErrVaultMembers   = errors.New("members")
	ErrVaultKeys      = errors.New("keys")
	ErrVaultHash      = errors.New("hash")
	ErrVaultItem      = errors.New("item")
	ErrVaultWraps     = errors.New("wraps")
)

var (
	vaultPattern = regexp.MustCompile(`^v_[A-Za-z0-9_-]{22}$`)
	hexPattern   = regexp.MustCompile(`^[0-9a-f]{32}$`)
)

// VaultMember is somebody in a vault.
type VaultMember struct {
	Kid  string `json:"kid"`
	Role string `json:"role"`
	JWK  JWK    `json:"jwk"`
	// Of a phone: its everyday key, and the one that signs "vault.release" and "vault.fill", and nothing else.
	Day     JWK `json:"day"`
	Release JWK `json:"release"`
	Open    struct {
		Alg string `json:"alg"`
		Key JWK    `json:"key"`
	} `json:"open"`
	Proof string `json:"proof"`
	Tried int64  `json:"tried"`
}

type vaultGrant struct {
	To string `json:"to"`
}

// VaultGone is somebody who was taken out, with the last change of theirs that counts.
type VaultGone struct {
	Kid  string `json:"kid"`
	Last int64  `json:"last"`
}

type rosterBody struct {
	Vault   string        `json:"vault"`
	N       int64         `json:"n"`
	Prev    string        `json:"prev"`
	Also    string        `json:"also"`
	Members []VaultMember `json:"members"`
	Gone    []VaultGone   `json:"gone"`
	List    struct {
		ID     string       `json:"id"`
		Grants []vaultGrant `json:"grants"`
	} `json:"list"`
	Sweep struct {
		ID     string       `json:"id"`
		Key    JWK          `json:"key"`
		Grants []vaultGrant `json:"grants"`
	} `json:"sweep"`
}

// VaultRoster is a roster that counts, with what its chain had before.
type VaultRoster struct {
	Hash  string
	Vault string
	N     int64
	By    string
	// Members of the vault, by the word of this roster.
	Members []VaultMember
	Gone    []VaultGone

	list, sweep   string
	sweepKey      JWK
	lists, sweeps []string
}

// Member finds a member by its id; nil when there is none.
func (r *VaultRoster) Member(kid string) *VaultMember {
	for i := range r.Members {
		if r.Members[i].Kid == kid {
			return &r.Members[i]
		}
	}
	return nil
}

func (r *VaultRoster) role(kid string) string {
	if m := r.Member(kid); m != nil {
		return m.Role
	}
	return ""
}

// VaultEntry is what a change says of one item.
type VaultEntry struct {
	Item string   `json:"item"`
	Ver  string   `json:"ver"`
	Over []string `json:"over"`
	Gone bool     `json:"gone"`
	Same bool     `json:"same"`
}

// VaultChange is a change that counts.
type VaultChange struct {
	Hash   string       `json:"-"`
	By     string       `json:"-"`
	Vault  string       `json:"vault"`
	Roster string       `json:"roster"`
	N      int64        `json:"n"`
	Prev   string       `json:"prev"`
	Items  []VaultEntry `json:"items"`
}

// VaultJoin is what somebody who wants in says of itself.
type VaultJoin struct {
	Role string `json:"role"`
	JWK  JWK    `json:"jwk"`
	Day  JWK    `json:"day"`
}

// VaultHash names a record (by its payload) or an item's text, exactly as sent.
func VaultHash(text string) string {
	sum := sha256.Sum256([]byte(text))
	return b64url.EncodeToString(sum[:])
}

// IsVaultID tells whether this has the form of a vault's id.
func IsVaultID(s string) bool { return vaultPattern.MatchString(s) }

// IsVaultHash tells whether this has the form of a record's or a text's name.
func IsVaultHash(s string) bool { return len(s) == 43 && isB64(s) }

// unsigned gives what a record says before anybody looked at its signature: to find out whose it has to be.
func unsigned(e Envelope, typ string) (map[string]any, bool) {
	if e.Shape() != nil {
		return nil, false
	}
	o, err := readPayload(e.Payload)
	if err != nil || o["typ"] != typ {
		return nil, false
	}
	_, issued := o["iat"].(int64)
	body, ok := o["body"].(map[string]any)
	return body, issued && ok
}

// into puts what has the right shape into its struct.
func into(body map[string]any, value any) bool {
	raw, err := json.Marshal(body)
	return err == nil && json.Unmarshal(raw, value) == nil
}

// --- shapes --------------------------------------------------------------------------------

// has tells whether this is an object with these names, and of the others only those in "may". A name that is not known
// makes it malformed, unlike in other records: it may be a limit that a newer version set, or something not closed.
func has(v any, need, may string) (map[string]any, bool) {
	o, ok := v.(map[string]any)
	if !ok {
		return nil, false
	}
	must := strings.Fields(need)
	for _, name := range must {
		if _, there := o[name]; !there {
			return nil, false
		}
	}
	can := strings.Fields(may)
	for name := range o {
		if !slices.Contains(must, name) && !slices.Contains(can, name) {
			return nil, false
		}
	}
	return o, true
}

func said(o map[string]any, name string) bool { _, there := o[name]; return there }

func matches(v any, test func(string) bool) bool {
	s, ok := v.(string)
	return ok && test(s)
}

func isHex(s string) bool   { return hexPattern.MatchString(s) }
func isNonce(s string) bool { return len(s) == 16 && isB64(s) }
func isVersion1(v any) bool { return v == int64(1) }
func isTrueWhenSaid(o map[string]any, name string) bool {
	return !said(o, name) || o[name] == true
}

func within(v any, least, most int64) bool {
	n, ok := v.(int64)
	return ok && n >= least && n <= most
}

func listOf(v any, least, most int, each func(any) bool) ([]any, bool) {
	l, ok := v.([]any)
	if !ok || len(l) < least || len(l) > most {
		return nil, false
	}
	for _, e := range l {
		if !each(e) {
			return nil, false
		}
	}
	return l, true
}

func once(names []string) bool {
	seen := make(map[string]bool, len(names))
	for _, n := range names {
		if seen[n] {
			return false
		}
		seen[n] = true
	}
	return true
}

// texts of one name in a list of objects whose shape is known.
func texts(list []any, name string) []string {
	out := make([]string, 0, len(list))
	for _, e := range list {
		o, _ := e.(map[string]any)
		s, _ := o[name].(string)
		out = append(out, s)
	}
	return out
}

func isKey(v any) bool {
	o, ok := has(v, "kty crv x y", "")
	return ok && jwkIn(o).Valid()
}

func isBox(v any) bool {
	o, ok := has(v, "epk n c", "")
	return ok && isKey(o["epk"]) && matches(o["n"], isNonce) && matches(o["c"], isB64)
}

func isOpen(v any) bool {
	o, ok := has(v, "alg key", "")
	return ok && o["alg"] == "p256" && isKey(o["key"])
}

func isGrant(to func(string) bool) func(any) bool {
	return func(v any) bool {
		o, ok := has(v, "to box", "")
		return ok && matches(o["to"], to) && isBox(o["box"])
	}
}

func isMember(v any) bool {
	o, ok := v.(map[string]any)
	if !ok {
		return false
	}
	need, may := "kid role jwk open", ""
	switch o["role"] {
	case RolePhone:
		need = "kid role jwk day release open proof"
	case RoleKit:
		may = "tried"
	case RoleService:
	default:
		return false
	}
	if _, ok := has(v, need, may); !ok || !matches(o["kid"], IsDeviceID) || !isKey(o["jwk"]) || !isOpen(o["open"]) {
		return false
	}
	if said(o, "tried") && !within(o["tried"], 1, maxWhole) {
		return false
	}
	return o["role"] != RolePhone || (isKey(o["day"]) && isKey(o["release"]) && (o["proof"] == "hardware" || o["proof"] == "word"))
}

func (m *VaultMember) keys() []JWK {
	if m.Role == RolePhone {
		return []JWK{m.JWK, m.Open.Key, m.Day, m.Release}
	}
	return []JWK{m.JWK, m.Open.Key}
}

func rosterIn(b map[string]any) (*rosterBody, bool) {
	if _, ok := has(b, "v n members gone list sweep", "vault prev also"); !ok || !isVersion1(b["v"]) || !within(b["n"], 1, maxWhole) {
		return nil, false
	}
	// The first one has no id yet, and nothing before it.
	if b["n"] == int64(1) {
		if said(b, "vault") || said(b, "prev") || said(b, "also") {
			return nil, false
		}
	} else if !matches(b["vault"], IsVaultID) || !matches(b["prev"], IsVaultHash) {
		return nil, false
	}
	if said(b, "also") && (!matches(b["also"], IsVaultHash) || b["also"] == b["prev"]) {
		return nil, false
	}
	members, ok := listOf(b["members"], 1, maxMembers, isMember)
	if !ok {
		return nil, false
	}
	count := map[string]int{}
	for _, role := range texts(members, "role") {
		count[role]++
	}
	if count[RolePhone] < 1 || count[RolePhone] > maxPhones || count[RoleKit] > 1 || count[RoleService] > maxServices {
		return nil, false
	}
	gone, ok := listOf(b["gone"], 0, maxGone, func(v any) bool {
		o, ok := has(v, "kid last", "")
		return ok && matches(o["kid"], IsDeviceID) && within(o["last"], 0, maxWhole)
	})
	if !ok || !once(append(texts(members, "kid"), texts(gone, "kid")...)) {
		return nil, false
	}
	ring := func(v any, need string) bool {
		o, ok := has(v, need, "")
		if !ok || !matches(o["id"], isHex) {
			return false
		}
		grants, ok := listOf(o["grants"], 0, maxMembers, isGrant(IsDeviceID))
		return ok && once(texts(grants, "to"))
	}
	if !ring(b["list"], "id grants") || !ring(b["sweep"], "id key grants") || !isKey(b["sweep"].(map[string]any)["key"]) {
		return nil, false
	}
	var r rosterBody
	if !into(b, &r) {
		return nil, false
	}
	// One key does one thing for one member.
	xs := []string{r.Sweep.Key.X}
	for i := range r.Members {
		for _, k := range r.Members[i].keys() {
			xs = append(xs, k.X)
		}
	}
	return &r, once(xs)
}

func changeIn(b map[string]any) (*VaultChange, bool) {
	if _, ok := has(b, "v vault roster n seen items", "prev"); !ok || !isVersion1(b["v"]) || !matches(b["vault"], IsVaultID) || !matches(b["roster"], IsVaultHash) || !within(b["n"], 1, maxWhole) {
		return nil, false
	}
	if b["n"] == int64(1) {
		if said(b, "prev") {
			return nil, false
		}
	} else if !matches(b["prev"], IsVaultHash) {
		return nil, false
	}
	seen, ok := listOf(b["seen"], 0, maxSeen, func(v any) bool {
		o, ok := has(v, "kid n hash", "")
		return ok && matches(o["kid"], IsDeviceID) && within(o["n"], 1, maxWhole) && matches(o["hash"], IsVaultHash)
	})
	if !ok || !once(texts(seen, "kid")) {
		return nil, false
	}
	items, ok := listOf(b["items"], 1, maxChangeItems, isEntry)
	if !ok || !once(texts(items, "item")) {
		return nil, false
	}
	var c VaultChange
	if !into(b, &c) {
		return nil, false
	}
	// One body belongs to one item, and does not take the place of itself.
	var bodies []string
	for _, i := range c.Items {
		if i.Ver != "" {
			bodies = append(bodies, i.Ver)
		}
		bodies = append(bodies, i.Over...)
	}
	return &c, once(bodies)
}

func isEntry(v any) bool {
	o, ok := has(v, "item over", "ver gone same")
	if !ok || !matches(o["item"], isHex) || !isTrueWhenSaid(o, "gone") || !isTrueWhenSaid(o, "same") {
		return false
	}
	over, ok := listOf(o["over"], 0, maxOver, func(v any) bool { return matches(v, IsVaultHash) })
	if !ok {
		return false
	}
	// Deleting names what it deletes; the same again has something it is the same as.
	if said(o, "gone") {
		return !said(o, "ver") && !said(o, "same") && len(over) > 0
	}
	return matches(o["ver"], IsVaultHash) && (!said(o, "same") || len(over) > 0)
}

type itemBody struct {
	Item string `json:"item"`
	List struct {
		Key string `json:"key"`
	} `json:"list"`
	Parts []struct {
		Wraps []vaultGrant `json:"wraps"`
	} `json:"parts"`
	Card []vaultGrant `json:"card"`
}

func itemIn(b map[string]any) (*itemBody, bool) {
	if _, ok := has(b, "v item list parts card", ""); !ok || !isVersion1(b["v"]) || !matches(b["item"], isHex) {
		return nil, false
	}
	list, ok := has(b["list"], "key n c", "")
	if !ok || !matches(list["key"], isHex) || !matches(list["n"], isNonce) || !matches(list["c"], isB64) {
		return nil, false
	}
	parts, ok := listOf(b["parts"], 0, maxParts, func(v any) bool {
		o, ok := has(v, "id kind by n c wraps", "")
		if !ok || !matches(o["id"], isHex) || !matches(o["by"], IsDeviceID) || !matches(o["n"], isNonce) || !matches(o["c"], isB64) {
			return false
		}
		if k := o["kind"]; k != "password" && k != "api" && k != "totp" && k != "note" {
			return false
		}
		// A wrap is for a member, or for a sweep key by its id.
		wraps, ok := listOf(o["wraps"], 1, maxMembers, isGrant(func(to string) bool { return IsDeviceID(to) || isHex(to) }))
		return ok && once(texts(wraps, "to"))
	})
	if !ok || !once(texts(parts, "id")) {
		return nil, false
	}
	card, ok := listOf(b["card"], 0, maxServices, func(v any) bool {
		o, ok := has(v, "to by box", "")
		return ok && matches(o["to"], IsDeviceID) && matches(o["by"], IsDeviceID) && isBox(o["box"])
	})
	if !ok || !once(texts(card, "to")) {
		return nil, false
	}
	var i itemBody
	return &i, into(b, &i)
}

func joinIn(b map[string]any) (*VaultJoin, bool) {
	phone := b["role"] == RolePhone
	need, may := "v role jwk open", ""
	if phone {
		need, may = "v role jwk day release open", "proof"
	}
	if _, ok := has(b, need, may); !ok || !isVersion1(b["v"]) || !(phone || b["role"] == RoleService) || !isKey(b["jwk"]) || !isOpen(b["open"]) {
		return nil, false
	}
	xs := []string{jwkIn(b["jwk"]).X, jwkIn(b["open"].(map[string]any)["key"]).X}
	if phone {
		if said(b, "proof") {
			p, ok := has(b["proof"], "jwk release open", "")
			if !ok {
				return nil, false
			}
			for _, chain := range p {
				if _, ok := listOf(chain, 1, 8, func(v any) bool { return matches(v, isB64) }); !ok {
					return nil, false
				}
			}
		}
		if !isKey(b["day"]) || !isKey(b["release"]) {
			return nil, false
		}
		xs = append(xs, jwkIn(b["day"]).X, jwkIn(b["release"]).X)
	}
	var j VaultJoin
	return &j, once(xs) && into(b, &j)
}

// vaultFits tells whether the body of an envelope for the vault has all it takes.
func vaultFits(typ string, body map[string]any) bool {
	switch typ {
	case TypeVaultRelease:
	case TypeVaultFill:
		_, ok := has(body, "vault req box", "")
		return ok && matches(body["vault"], IsVaultID) && matches(body["req"], IsVaultHash) && isBox(body["box"])
	default:
		_, ok := has(body, "vault", "")
		return ok && matches(body["vault"], IsVaultID)
	}
	if _, ok := has(body, "vault req item ver part scope box", ""); !ok {
		return false
	}
	scope, ok := has(body["scope"], "count seconds", "")
	return ok && matches(body["vault"], IsVaultID) && matches(body["req"], IsVaultHash) && matches(body["item"], isHex) && matches(body["ver"], IsVaultHash) && matches(body["part"], isHex) && isBox(body["box"]) &&
		within(scope["count"], 1, maxScopeCount) && within(scope["seconds"], 1, maxScopeSeconds)
}

// --- rosters -------------------------------------------------------------------------------

// ReadRoster checks a roster on top of the one before it (nil: it is the first of a vault). One that joins two that came
// after the same one ("also") counts on top of either.
func ReadRoster(e Envelope, prev *VaultRoster, now time.Time) (*VaultRoster, error) {
	body, ok := unsigned(e, RecordRoster)
	if !ok {
		return nil, ErrVaultMalformed
	}
	b, ok := rosterIn(body)
	if !ok {
		return nil, ErrVaultMalformed
	}
	for _, m := range b.Members {
		if id, err := DeviceID(m.JWK); err != nil || id != m.Kid {
			return nil, ErrVaultMalformed
		}
	}
	next := &VaultRoster{Hash: VaultHash(e.Payload), N: b.N, By: e.Kid, Members: b.Members, Gone: b.Gone, list: b.List.ID, sweep: b.Sweep.ID, sweepKey: b.Sweep.Key}
	from := prev
	if from == nil {
		from = next
	}
	joins := b.Also != ""
	signer := from.Member(e.Kid)
	if signer == nil || signer.Role == RoleService || (signer.Role == RoleKit && (prev == nil || joins)) {
		return nil, ErrVaultSigner
	}
	if _, err := VerifyRecord(e, signer.JWK, RecordRoster, now); err != nil {
		return nil, ErrVaultSignature
	}
	switch {
	case prev == nil:
		if b.N != 1 {
			return nil, ErrVaultOrder
		}
		next.Vault = "v_" + next.Hash[:22]
	case b.Vault != prev.Vault,
		!joins && (b.Prev != prev.Hash || b.N != prev.N+1),
		joins && ((b.Prev != prev.Hash && b.Also != prev.Hash) || b.N <= prev.N):
		return nil, ErrVaultOrder
	default:
		next.Vault = prev.Vault
	}
	if !mayFollow(prev, next, signer, joins) {
		return nil, ErrVaultMembers
	}
	if !keysFit(prev, next, b, signer, joins) {
		return nil, ErrVaultKeys
	}
	if prev != nil && !joins {
		next.lists, next.sweeps = slices.Clone(prev.lists), slices.Clone(prev.sweeps)
	}
	if !slices.Contains(next.lists, next.list) {
		next.lists = append(next.lists, next.list)
	}
	if !slices.Contains(next.sweeps, next.sweep) {
		next.sweeps = append(next.sweeps, next.sweep)
	}
	return next, nil
}

// mayFollow tells whether the members of a roster can come after those of the one before, by the word of whoever signed it.
func mayFollow(prev, next *VaultRoster, signer *VaultMember, joins bool) bool {
	// The first: the phone that makes it, and maybe the kit.
	if prev == nil {
		for _, m := range next.Members {
			if m.Kid != signer.Kid && m.Role != RoleKit {
				return false
			}
		}
		return len(next.Gone) == 0
	}
	added := map[string]int{}
	news := 0
	for _, m := range next.Members {
		before := prev.Member(m.Kid)
		if before == nil {
			added[m.Role]++
			news++
			continue
		}
		// Whoever stays, stays as they were; only that the kit was tried again is noted.
		if before.Role != m.Role || before.Proof != m.Proof || before.Tried > m.Tried || !slices.Equal(before.keys(), m.keys()) {
			return false
		}
	}
	gone := map[string]int64{}
	for _, g := range next.Gone {
		gone[g.Kid] = g.Last
	}
	// Whoever is out stays out, with the same last change; of two rosters that are joined the earlier one counts.
	for _, g := range prev.Gone {
		if last, there := gone[g.Kid]; !there || last > g.Last || (!joins && last != g.Last) {
			return false
		}
	}
	left := 0
	for _, m := range prev.Members {
		if next.Member(m.Kid) != nil {
			continue
		}
		left++
		if last, there := gone[m.Kid]; !there || (m.Role != RolePhone && last != 0) {
			return false
		}
	}
	if joins {
		return news == 0
	}
	if len(next.Gone) != len(prev.Gone)+left {
		return false
	}
	// The kit lets one new phone in, with a new kit in its own place, and nobody else.
	if signer.Role == RoleKit {
		return news == 2 && added[RolePhone] == 1 && added[RoleKit] == 1 && next.Member(signer.Kid) == nil
	}
	return true
}

// keysFit tells whether both keys are new when somebody who had them left, and each is given to just those who get it
// and do not have it.
func keysFit(prev, next *VaultRoster, b *rosterBody, signer *VaultMember, joins bool) bool {
	anew := prev == nil || joins || signer.Role == RoleKit
	phoneLeft, kitLeft := false, false
	list, sweep := true, true
	if prev != nil {
		for _, m := range prev.Members {
			if next.Member(m.Kid) == nil {
				phoneLeft = phoneLeft || m.Role == RolePhone
				kitLeft = kitLeft || m.Role == RoleKit
			}
		}
		list, sweep = next.list != prev.list, next.sweep != prev.sweep
		if list && slices.Contains(prev.lists, next.list) {
			return false
		}
		if sweep && (slices.Contains(prev.sweeps, next.sweep) || next.sweepKey.X == prev.sweepKey.X) {
			return false
		}
		if !sweep && next.sweepKey != prev.sweepKey {
			return false
		}
	}
	if ((anew || phoneLeft || kitLeft) && !list) || ((anew || phoneLeft) && !sweep) {
		return false
	}
	given := func(grants []vaultGrant, all bool, kit bool) bool {
		to := map[string]bool{}
		for _, m := range next.Members {
			if (m.Role == RolePhone || (kit && m.Role == RoleKit)) && (all || prev.Member(m.Kid) == nil) {
				to[m.Kid] = true
			}
		}
		for _, g := range grants { // each of them once
			if !to[g.To] {
				return false
			}
		}
		return len(grants) == len(to)
	}
	return given(b.List.Grants, list, true) && given(b.Sweep.Grants, sweep, false)
}

// --- changes, items, joins -----------------------------------------------------------------

// ReadChange checks a change. "chain": the rosters so far, the newest last. "last" gives the number and the hash of the last
// change of that phone that was taken, 0 when there is none.
func ReadChange(e Envelope, chain []*VaultRoster, last func(kid string) (int64, string), now time.Time) (*VaultChange, error) {
	body, ok := unsigned(e, RecordChange)
	if !ok {
		return nil, ErrVaultMalformed
	}
	c, ok := changeIn(body)
	if !ok {
		return nil, ErrVaultMalformed
	}
	i := slices.IndexFunc(chain, func(r *VaultRoster) bool { return r.Hash == c.Roster })
	if i < 0 || chain[i].Vault != c.Vault {
		return nil, ErrVaultRoster
	}
	signer := chain[i].Member(e.Kid)
	if signer == nil || signer.Role != RolePhone {
		return nil, ErrVaultSigner
	}
	if _, err := VerifyRecord(e, signer.JWK, RecordChange, now); err != nil {
		return nil, ErrVaultSignature
	}
	for _, g := range chain[len(chain)-1].Gone {
		if g.Kid == e.Kid && c.N > g.Last {
			return nil, ErrVaultLate
		}
	}
	if n, hash := last(e.Kid); c.N != n+1 || c.Prev != hash {
		return nil, ErrVaultOrder
	}
	c.Hash, c.By = VaultHash(e.Payload), e.Kid
	return c, nil
}

// ReadItem checks the text that a change names as the new one of an item, and tells which services have a card in it.
// "roster" is the one that the change names.
func ReadItem(text, ver, item string, roster *VaultRoster) ([]string, error) {
	if len(text) > MaxVaultText {
		return nil, ErrVaultMalformed
	}
	if VaultHash(text) != ver {
		return nil, ErrVaultHash
	}
	body, err := readPayload(text)
	if err != nil {
		return nil, ErrVaultMalformed
	}
	b, ok := itemIn(body)
	if !ok {
		return nil, ErrVaultMalformed
	}
	if b.Item != item {
		return nil, ErrVaultItem
	}
	// The title is closed for those who are in now. A secret may be closed for a sweep key from before: its part was taken
	// over as it is.
	if b.List.Key != roster.list {
		return nil, ErrVaultWraps
	}
	for _, p := range b.Parts {
		for _, w := range p.Wraps {
			if role := roster.role(w.To); role != RolePhone && role != RoleKit && !slices.Contains(roster.sweeps, w.To) {
				return nil, ErrVaultWraps
			}
		}
	}
	cards := []string{}
	for _, c := range b.Card {
		if roster.role(c.To) != RoleService {
			return nil, ErrVaultWraps
		}
		cards = append(cards, c.To)
	}
	return cards, nil
}

// ReadJoin checks what somebody who wants in says of itself.
func ReadJoin(e Envelope, now time.Time) (*VaultJoin, error) {
	body, ok := unsigned(e, RecordJoin)
	if !ok {
		return nil, ErrVaultMalformed
	}
	j, ok := joinIn(body)
	if !ok {
		return nil, ErrVaultMalformed
	}
	if id, err := DeviceID(j.JWK); err != nil || id != e.Kid {
		return nil, ErrVaultSigner
	}
	if _, err := VerifyRecord(e, j.JWK, RecordJoin, now); err != nil {
		return nil, ErrVaultSignature
	}
	return j, nil
}
