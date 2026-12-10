package convert

import (
	"encoding/base64"
	"encoding/csv"
	"errors"
	"fmt"
	"html"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"minilauncher/plugins"
)

type Converter struct {
	ID   string
	Name string

	Keywords []string

	Convert func(input string) (string, error)

	Summary func(output string) string
}

var converters = []Converter{
	{ID: "base64-encode", Name: "Base64 エンコード", Keywords: []string{"b64", "encode"}, Convert: base64Encode},
	{ID: "base64-decode", Name: "Base64 デコード", Keywords: []string{"b64", "decode"}, Convert: base64Decode},
	{ID: "url-encode", Name: "URL エンコード", Keywords: []string{"percent", "encode"}, Convert: urlEncode},
	{ID: "url-decode", Name: "URL デコード", Keywords: []string{"percent", "decode"}, Convert: urlDecode},
	{ID: "url-encode-whole", Name: "URL エンコード（全体）", Keywords: []string{"percent", "encode", "uri", "full", "全体"}, Convert: urlEncodeWhole},
	{ID: "url-decode-whole", Name: "URL デコード（全体）", Keywords: []string{"percent", "decode", "uri", "full", "全体"}, Convert: urlDecodeWhole},
	{ID: "html-escape", Name: "HTML エスケープ", Keywords: []string{"entity", "encode", "エンコード"}, Convert: htmlEscape},
	{ID: "html-unescape", Name: "HTML アンエスケープ", Keywords: []string{"entity", "decode", "デコード"}, Convert: htmlUnescape},
	{ID: "unicode-escape", Name: "Unicode エスケープ", Keywords: []string{"ユニコード", "encode", "エンコード"}, Convert: unicodeEscape},
	{ID: "unicode-unescape", Name: "Unicode アンエスケープ", Keywords: []string{"ユニコード", "decode", "デコード"}, Convert: unicodeUnescape},
	{ID: "csv-tsv", Name: "CSV → TSV", Keywords: []string{"csv2tsv", "tab", "タブ"}, Convert: csvToTSV, Summary: tableSize},
}

func base64Encode(input string) (string, error) {
	return base64.StdEncoding.EncodeToString([]byte(input)), nil
}

func base64Decode(input string) (string, error) {
	compact := strings.Map(func(r rune) rune {
		switch r {
		case '\t', '\r', '\n':
			return -1
		case '-':
			return '+'
		case '_':
			return '/'
		}
		return r
	}, strings.TrimSpace(input))
	compact = strings.TrimRight(compact, "=")
	decoded, err := base64.RawStdEncoding.DecodeString(compact)
	if err != nil || compact == "" {
		return "", errors.New("Base64 として読めません。")
	}
	if !utf8.Valid(decoded) {
		return "", errors.New("Base64 として読めないか、中身が文字ではありません。")
	}
	return string(decoded), nil
}

func urlEncode(input string) (string, error) {
	return strings.ReplaceAll(url.QueryEscape(input), "+", "%20"), nil
}

// URL の区切りに使う文字（RFC 3986 の reserved）。全体のエンコードではそのまま残し、
// 全体のデコードでは、これを表す %XX を戻さずに残す（戻すと URL の区切りが変わってしまう）。
const urlReserved = ":/?#[]@!$&'()*+,;="

// もとから %XX になっている箇所も残す。二重にエンコードしないためで、JavaScript の encodeURI とはここが違う。
const urlWholeKeep = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~" + urlReserved

func urlEncodeWhole(input string) (string, error) {
	input = strings.TrimSpace(input)
	var b strings.Builder
	for i := 0; i < len(input); i++ {
		c := input[i]
		switch {
		case strings.IndexByte(urlWholeKeep, c) >= 0:
			b.WriteByte(c)
		case c == '%' && i+2 < len(input) && isHex(input[i+1]) && isHex(input[i+2]):
			b.WriteByte(c)
		default:
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String(), nil
}

func urlDecodeWhole(input string) (string, error) {
	input = strings.TrimSpace(input)
	var b strings.Builder
	for i := 0; i < len(input); i++ {
		if input[i] == '%' && i+2 < len(input) {
			if c, err := strconv.ParseUint(input[i+1:i+3], 16, 8); err == nil {
				if strings.IndexByte(urlReserved, byte(c)) >= 0 {
					b.WriteString(input[i : i+3])
				} else {
					b.WriteByte(byte(c))
				}
				i += 2
				continue
			}
		}
		b.WriteByte(input[i])
	}
	if !utf8.ValidString(b.String()) {
		return "", errors.New("デコードした結果が文字になりません（UTF-8 以外の文字コードかもしれません）。")
	}
	return b.String(), nil
}

func isHex(c byte) bool {
	return '0' <= c && c <= '9' || 'a' <= c && c <= 'f' || 'A' <= c && c <= 'F'
}

func urlDecode(input string) (string, error) {
	decoded, err := url.QueryUnescape(input)
	if err != nil {
		return "", errors.New("URL エンコードとして読めません（% のあとが16進数2桁になっていません）。")
	}
	if !utf8.ValidString(decoded) {
		return "", errors.New("デコードした結果が文字になりません（UTF-8 以外の文字コードかもしれません）。")
	}
	return decoded, nil
}

// " は、よく使われる書き方の &quot; にする（標準ライブラリの html.EscapeString は &#34; と書く）。
var htmlEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#39;")

func htmlEscape(input string) (string, error) { return htmlEscaper.Replace(input), nil }

func htmlUnescape(input string) (string, error) { return html.UnescapeString(input), nil }

func unicodeEscape(input string) (string, error) {
	var b strings.Builder
	for _, r := range input {
		if r < 0x80 {
			b.WriteRune(r)
			continue
		}
		if r1, r2 := utf16.EncodeRune(r); r1 != utf8.RuneError {
			fmt.Fprintf(&b, `\u%04x\u%04x`, r1, r2)
		} else {
			fmt.Fprintf(&b, `\u%04x`, r)
		}
	}
	return b.String(), nil
}

func unicodeUnescape(input string) (string, error) {
	var b strings.Builder
	for i := 0; i < len(input); {
		if r, n := escapedRune(input[i:]); n > 0 {
			if utf16.IsSurrogate(r) {
				if low, m := escapedRune(input[i+n:]); m > 0 {
					if pair := utf16.DecodeRune(r, low); pair != utf8.RuneError {
						b.WriteRune(pair)
						i += n + m
						continue
					}
				}
				b.WriteString(input[i : i+n])
				i += n
				continue
			}
			b.WriteRune(r)
			i += n
			continue
		}
		b.WriteByte(input[i])
		i++
	}
	return b.String(), nil
}

func escapedRune(s string) (rune, int) {
	if len(s) < 2 || s[0] != '\\' {
		return 0, 0
	}
	digits := 0
	switch s[1] {
	case 'u':
		digits = 4
	case 'U':
		digits = 8
	}
	if digits == 0 || len(s) < 2+digits {
		return 0, 0
	}
	code, err := strconv.ParseUint(s[2:2+digits], 16, 32)
	if err != nil || code > utf8.MaxRune {
		return 0, 0
	}
	return rune(code), 2 + digits
}

func csvToTSV(input string) (string, error) {
	reader := csv.NewReader(strings.NewReader(strings.TrimPrefix(input, "\ufeff"))) // Excel が付ける BOM は捨てる
	reader.FieldsPerRecord = -1
	reader.LazyQuotes = true
	records, err := reader.ReadAll()
	if err != nil {
		return "", errors.New("CSV として読めません。")
	}
	if len(records) == 0 {
		return "", errors.New("CSV の行がありません。")
	}
	inCell := strings.NewReplacer("\r\n", " ", "\n", " ", "\r", " ", "\t", " ")
	lines := make([]string, len(records))
	for i, record := range records {
		for j, cell := range record {
			record[j] = inCell.Replace(cell)
		}
		lines[i] = strings.Join(record, "\t")
	}
	return strings.Join(lines, "\n"), nil
}

func tableSize(tsv string) string {
	lines := strings.Split(tsv, "\n")
	columns := 0
	for _, line := range lines {
		if n := strings.Count(line, "\t") + 1; n > columns {
			columns = n
		}
	}
	return plugins.Thousands(columns) + " 列 × " + plugins.Thousands(len(lines)) + " 行"
}
