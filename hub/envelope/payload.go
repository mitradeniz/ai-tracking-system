package envelope

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The JSON of a signed payload, taken only when it can be read in one way (packages/core/src/payload.ts says
// why). encoding/json by itself takes "KID" for "kid", merges an object that stands there twice, stops at
// the end of the first value and puts U+FFFD for half of a character; the computers and the phone do not.

const (
	maxDepth = 32
	maxWhole = 1<<53 - 1
)

var (
	// Small letters only: json.Unmarshal, which does not look at the case, finds the same name.
	namePattern  = regexp.MustCompile(`^[a-z]{1,32}$`)
	wholePattern = regexp.MustCompile(`^(?:0|[1-9][0-9]{0,15})$`)
	idPattern    = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	jtiPattern   = regexp.MustCompile(`^[A-Za-z0-9_-]{16,64}$`)
	errReading   = errors.New("not JSON that is read in one way")
)

// decode reads base64url in the one spelling its bytes have: the package's decoder passes over line breaks,
// and over bits of the last character that are no part of them.
func decode(s string) ([]byte, error) {
	if strings.ContainsAny(s, "\r\n") {
		return nil, errors.New("not base64url")
	}
	return b64url.Strict().DecodeString(s)
}

// readPayload gives the object in a payload, or an error when it is none or could be read in another way too.
func readPayload(encoded string) (map[string]any, error) {
	raw, err := decode(encoded)
	if err != nil || !utf8.Valid(raw) || !json.Valid(raw) || halfCharacter(raw) {
		return nil, errReading
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	v, err := readValue(dec, 0)
	if err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, errReading
	}
	o, ok := v.(map[string]any)
	if !ok {
		return nil, errReading
	}
	return o, nil
}

func readValue(dec *json.Decoder, depth int) (any, error) {
	t, err := dec.Token()
	if err != nil {
		return nil, errReading
	}
	switch v := t.(type) {
	case json.Number:
		n, err := strconv.ParseInt(string(v), 10, 64)
		if err != nil || n > maxWhole || !wholePattern.MatchString(string(v)) {
			return nil, errReading
		}
		return n, nil
	case json.Delim:
		if depth == maxDepth {
			return nil, errReading
		}
		if v == '[' {
			list := []any{}
			for dec.More() {
				e, err := readValue(dec, depth+1)
				if err != nil {
					return nil, err
				}
				list = append(list, e)
			}
			_, err := dec.Token()
			return list, err
		}
		o := map[string]any{}
		for dec.More() {
			t, err := dec.Token()
			name, ok := t.(string)
			if err != nil || !ok || !namePattern.MatchString(name) {
				return nil, errReading
			}
			if _, twice := o[name]; twice {
				return nil, errReading
			}
			if o[name], err = readValue(dec, depth+1); err != nil {
				return nil, err
			}
		}
		_, err := dec.Token()
		return o, err
	default:
		return v, nil
	}
}

// halfCharacter tells whether an escape in this JSON stands for one half of a character that takes two.
func halfCharacter(raw []byte) bool {
	unit := func(i int) uint64 {
		if i+6 > len(raw) || raw[i] != '\\' || raw[i+1] != 'u' {
			return 0
		}
		n, _ := strconv.ParseUint(string(raw[i+2:i+6]), 16, 16)
		return n
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] != '\\' {
			continue
		}
		switch n := unit(i); {
		case n >= 0xDC00 && n <= 0xDFFF:
			return true
		case n >= 0xD800 && n <= 0xDBFF:
			if low := unit(i + 6); low < 0xDC00 || low > 0xDFFF {
				return true
			}
			i += 11
		default:
			// The character after the backslash is part of the escape, also when it is one itself.
			i++
		}
	}
	return false
}

// "vault" is the vault's service on a Mac (docs/cloud/vault.md): no computer and no phone.
var kinds = map[string]bool{"node": true, "app": true, "browser": true, "vault": true}

// fits tells whether an approval, a revocation or the removal of a project has all it takes, of the right kind: what is missing is not guessed.
func fits(typ string, body map[string]any) bool {
	switch typ {
	case TypeRevoke:
		kid, _ := body["kid"].(string)
		return IsDeviceID(kid)
	case TypeRemove:
		project, _ := body["project"].(string)
		return idPattern.MatchString(project)
	case TypeTrust:
		d, _ := body["device"].(map[string]any)
		kid, _ := d["kid"].(string)
		_, named := d["name"].(string)
		kind, _ := d["kind"].(string)
		if strong, said := d["strong"]; said {
			// A strong key may change devices, whatever its kind: a vault's service never has one.
			if b, ok := strong.(bool); !ok || (b && kind == "vault") {
				return false
			}
		}
		id, err := DeviceID(jwkIn(d["jwk"]))
		return err == nil && id == kid && named && kinds[kind]
	case TypeVaultRelease, TypeVaultFill, TypeVaultUnlock, TypeVaultRead, TypeVaultRemove:
		return vaultFits(typ, body)
	}
	return true
}

func jwkIn(v any) JWK {
	o, _ := v.(map[string]any)
	text := func(name string) string { s, _ := o[name].(string); return s }
	return JWK{Kty: text("kty"), Crv: text("crv"), X: text("x"), Y: text("y")}
}
