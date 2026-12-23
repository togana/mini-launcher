package plugins

import (
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

func Fold(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch {
		case r >= 0xFF01 && r <= 0xFF5E:
			r -= 0xFEE0
		case r == 0x3000:
			r = ' '
		case r >= 0x3041 && r <= 0x3096:
			r += 0x60
		}
		b.WriteRune(unicode.ToLower(r))
	}
	return strings.Join(strings.Fields(b.String()), " ")
}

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

func OneLine(s string, limit int) string {
	cut := len(s) > limit*4
	if cut {
		s = CutUTF8(s, limit*4)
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

func CutUTF8(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	for limit > 0 && !utf8.RuneStart(s[limit]) {
		limit--
	}
	return s[:limit]
}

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

func FileSize(bytes int64) string {
	switch {
	case bytes < 1024:
		return Thousands(int(bytes)) + " B"
	case bytes < 1024*1024:
		return Thousands(int((bytes+512)/1024)) + " KB"
	case bytes < 1024*1024*1024:
		return tenths(bytes, 1024*1024) + " MB"
	default:
		return tenths(bytes, 1024*1024*1024) + " GB"
	}
}

func tenths(bytes, unit int64) string {
	n := (bytes*10 + unit/2) / unit
	return Thousands(int(n/10)) + "." + strconv.Itoa(int(n%10))
}
