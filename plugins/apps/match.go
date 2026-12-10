package apps

import (
	"strings"
	"unicode"

	"minilauncher/plugins"
)

// tier は検索語とアプリ名の一致の強さ。大きいほど上位に並ぶ。
type tier int

const (
	tierNone       tier = iota
	tierFuzzy           // 文字が順番どおりに含まれる（"sfr" → Safari）
	tierSubstring       // 途中に含まれる（"ord" → Word）
	tierAcronym         // 単語の頭文字（"vsc" → Visual Studio Code）
	tierWordPrefix      // 2語目以降の先頭（"code" → Visual Studio Code）
	tierPrefix          // 先頭一致
	tierExact           // 完全一致
)

// normalize は比較用に文字列をそろえる（小文字、全角→半角、ひらがな→カタカナ）。
func normalize(s string) string { return plugins.Fold(s) }

// splitWords は表示名を単語に分ける。空白・記号のほか、
// "TextEdit" のような大文字の切れ目でも分割する。結果は normalize 済み。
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

// isSubsequence は q の文字が t に順番どおり現れるかを返す。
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

// match は normalize 済みの検索語 q が、名前（norm と words）にどの強さで
// 一致するかを返す。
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
