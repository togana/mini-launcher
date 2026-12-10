package apps

import (
	"strings"
	"unicode"

	"minilauncher/plugins"
)

type tier int

const (
	tierNone tier = iota
	tierFuzzy
	tierSubstring
	tierAcronym
	tierWordPrefix
	tierPrefix
	tierExact
)

func normalize(s string) string { return plugins.Fold(s) }

func splitWords(s string) []string {
	var words []string
	var cur []rune
	flush := func() {
		if len(cur) > 0 {
			words = append(words, normalize(string(cur)))
			cur = cur[:0]
		}
	}
	var prev rune
	for _, r := range s {
		switch {
		case !unicode.IsLetter(r) && !unicode.IsDigit(r):
			flush()
		case unicode.IsUpper(r) && unicode.IsLower(prev):
			flush()
			cur = append(cur, r)
		default:
			cur = append(cur, r)
		}
		prev = r
	}
	flush()
	return words
}

func isSubsequence(q, t string) bool {
	qr := []rune(q)
	if len(qr) == 0 {
		return true
	}
	i := 0
	for _, r := range t {
		if r == qr[i] {
			i++
			if i == len(qr) {
				return true
			}
		}
	}
	return false
}

func match(q, norm string, words []string) tier {
	if q == "" || norm == "" {
		return tierNone
	}
	if q == norm {
		return tierExact
	}
	if strings.HasPrefix(norm, q) {
		return tierPrefix
	}
	for i, w := range words {
		if i > 0 && strings.HasPrefix(w, q) {
			return tierWordPrefix
		}
	}
	compact := strings.ReplaceAll(q, " ", "")
	if len(words) > 1 && len([]rune(compact)) >= 2 {
		var initials []rune
		for _, w := range words {
			for _, r := range w {
				initials = append(initials, r)
				break
			}
		}
		if strings.HasPrefix(string(initials), compact) {
			return tierAcronym
		}
	}
	if strings.Contains(norm, q) {
		return tierSubstring
	}
	if len([]rune(compact)) >= 2 && isSubsequence(compact, norm) {
		return tierFuzzy
	}
	return tierNone
}
