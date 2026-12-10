package plugins

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// プラグインを書くときによく要る、文字まわりの小さな道具。

// Fold は、検索で比べやすいように文字をそろえる。名前で候補を探すプラグイン向け。
//   - 英字は小文字に
//   - 全角の英数字・記号は半角に（日本語入力が全角英数のままでも探せる）
//   - ひらがなはカタカナに（変換前の「めも」で「メモ」に当たる）
//   - 前後の空白は取り、途中の空白の並びは1個に
func Fold(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch {
		case r >= 0xFF01 && r <= 0xFF5E: // 全角の英数字・記号
			r -= 0xFEE0
		case r == 0x3000: // 全角の空白
			r = ' '
		case r >= 0x3041 && r <= 0x3096: // ひらがな
			r += 0x60
		}
		b.WriteRune(unicode.ToLower(r))
	}
	return strings.Join(strings.Fields(b.String()), " ")
}

// Match は、検索語 words のすべてが names のどれかに当たるかを返す。名前で候補を探すプラグイン向け。
// names は候補の名前に入っている語や別名、words は検索欄の入力を語に分けたもの。
// どちらも Fold でそろえてから渡す。words が空なら false。
//
// 語は、名前の先頭からの一致で当たる（"enc" は "encode" に当たる）。ただし短い語（英数字で
// 2文字以下、かなや漢字で1文字）は、names のどれかとちょうど同じときだけ当たる。アプリ名を
// 打っている途中の1〜2文字で、関係のない候補が次々に出てこないようにするため。
func Match(names, words []string) bool {
	for _, word := range words {
		n := utf8.RuneCountInString(word)
		long := n >= 3 || (n == 2 && word[0] >= utf8.RuneSelf)
		hit := false
		for _, name := range names {
			hit = hit || name == word || (long && strings.HasPrefix(name, word))
		}
		if !hit {
			return false
		}
	}
	return len(words) > 0
}

// OneLine は s を一覧の1行に出せる形にする。改行や空白の並びを1個の空白にまとめ、
// limit バイトを超える分は切って「…」を付ける。
func OneLine(s string, limit int) string {
	cut := len(s) > limit*4
	if cut {
		s = CutUTF8(s, limit*4) // 巨大な文字列を丸ごと処理しないよう、先に粗く切る
	}
	s = strings.Join(strings.Fields(s), " ")
	if len(s) > limit {
		s, cut = CutUTF8(s, limit), true
	}
	if cut {
		s += "…"
	}
	return s
}

// CutUTF8 は s を limit バイト以内で、文字の途中にならない位置で切る。
func CutUTF8(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	for limit > 0 && !utf8.RuneStart(s[limit]) {
		limit--
	}
	return s[:limit]
}

// Thousands は整数を「1,234,567」のように3桁ごとに区切って書く。
func Thousands(n int) string {
	sign := ""
	if n < 0 {
		sign, n = "-", -n
	}
	digits := []byte{}
	for i := 0; n > 0 || i == 0; i++ {
		if i > 0 && i%3 == 0 {
			digits = append(digits, ',')
		}
		digits = append(digits, byte('0'+n%10))
		n /= 10
	}
	for i, j := 0, len(digits)-1; i < j; i, j = i+1, j-1 {
		digits[i], digits[j] = digits[j], digits[i]
	}
	return sign + string(digits)
}

// FileSize はバイト数を「12 KB」「1.2 MB」のように書く。
func FileSize(bytes int64) string {
	switch {
	case bytes < 1024:
		return Thousands(int(bytes)) + " B"
	case bytes < 1024*1024:
		return Thousands(int((bytes+512)/1024)) + " KB"
	default:
		tenths := (bytes*10 + 512*1024) / (1024 * 1024)
		return Thousands(int(tenths/10)) + "." + string(rune('0'+tenths%10)) + " MB"
	}
}
