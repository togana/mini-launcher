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

// Converter は変換1つ。
type Converter struct {
	ID   string // 見分けるための名前（英小文字。あとから変えない）
	Name string // 画面に出す名前

	// Keywords は、名前のほかに検索に使う語（英小文字かカタカナ）。
	// 名前に入っている語は書かなくてよい。「変換」と打てばどの変換も出るので、それも書かなくてよい。
	Keywords []string

	// Convert は変換の本体。変換できない入力のときは、理由を1文で書いたエラーを返す。
	Convert func(input string) (string, error)

	// Summary は、一覧に結果の冒頭の代わりに出す一言（省略可）。
	Summary func(output string) string
}

// converters は変換の一覧。上から順に表示される。
// 変換を足すときは、ここに1つ書き足す（関数はこのファイルの下に置く）。
var converters = []Converter{
	{ID: "base64-encode", Name: "Base64 エンコード", Keywords: []string{"b64", "encode"}, Convert: base64Encode},
	{ID: "base64-decode", Name: "Base64 デコード", Keywords: []string{"b64", "decode"}, Convert: base64Decode},
	{ID: "url-encode", Name: "URL エンコード", Keywords: []string{"percent", "encode"}, Convert: urlEncode},
	{ID: "url-decode", Name: "URL デコード", Keywords: []string{"percent", "decode"}, Convert: urlDecode},
	{ID: "html-escape", Name: "HTML エスケープ", Keywords: []string{"entity", "encode", "エンコード"}, Convert: htmlEscape},
	{ID: "html-unescape", Name: "HTML アンエスケープ", Keywords: []string{"entity", "decode", "デコード"}, Convert: htmlUnescape},
	{ID: "unicode-escape", Name: "Unicode エスケープ", Keywords: []string{"ユニコード", "encode", "エンコード"}, Convert: unicodeEscape},
	{ID: "unicode-unescape", Name: "Unicode アンエスケープ", Keywords: []string{"ユニコード", "decode", "デコード"}, Convert: unicodeUnescape},
	{ID: "csv-tsv", Name: "CSV → TSV", Keywords: []string{"csv2tsv", "tab", "タブ"}, Convert: csvToTSV, Summary: tableSize},
}

// ---- Base64 ----

func base64Encode(input string) (string, error) {
	return base64.StdEncoding.EncodeToString([]byte(input)), nil
}

// base64Decode は、途中の改行、URL 用の文字（- と _）、末尾の = の省略を受け付ける。
func base64Decode(input string) (string, error) {
	compact := strings.Map(func(r rune) rune {
		switch r {
		case '\t', '\r', '\n': // 長い Base64 は途中で改行されていることが多い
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
		// 普通の英単語も Base64 の文字だけでできているので、「Base64 ではない」場合もここに来る。
		return "", errors.New("Base64 として読めないか、中身が文字ではありません。")
	}
	return string(decoded), nil
}

// ---- URL ----

// urlEncode は英数字と - _ . ~ 以外を %XX にする（空白は %20）。
func urlEncode(input string) (string, error) {
	return strings.ReplaceAll(url.QueryEscape(input), "+", "%20"), nil
}

// urlDecode は %XX を元の文字に戻す。+ は空白として読む。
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

// ---- HTML ----

// htmlEscape は HTML の中で特別な意味を持つ5文字（& < > " '）を書き換える。
// " は、よく使われる書き方の &quot; にする（標準ライブラリの html.EscapeString は &#34; と書く）。
var htmlEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;", "'", "&#39;")

func htmlEscape(input string) (string, error) { return htmlEscaper.Replace(input), nil }

// htmlUnescape は &amp; &#12354; &#x3042; などを元の文字に戻す。
func htmlUnescape(input string) (string, error) { return html.UnescapeString(input), nil }

// ---- Unicode エスケープ（あ ⇄ \u3042） ----

// unicodeEscape は ASCII 以外の文字を \uXXXX にする。絵文字などは2つ組（サロゲートペア）で書く。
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

// unicodeUnescape は \uXXXX と \UXXXXXXXX を文字に戻す。それ以外の部分はそのまま残す。
func unicodeUnescape(input string) (string, error) {
	var b strings.Builder
	for i := 0; i < len(input); {
		if r, n := escapedRune(input[i:]); n > 0 {
			// 上位サロゲートのあとに下位サロゲートが続いていれば、1文字にまとめる。
			if utf16.IsSurrogate(r) {
				if low, m := escapedRune(input[i+n:]); m > 0 {
					if pair := utf16.DecodeRune(r, low); pair != utf8.RuneError {
						b.WriteRune(pair)
						i += n + m
						continue
					}
				}
				// 片方だけのサロゲートは文字にできないので、書かれていたまま残す。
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

// escapedRune は s の先頭が \uXXXX か \UXXXXXXXX なら、その文字と長さを返す。違えば長さ 0。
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

// ---- CSV → TSV ----

// csvToTSV はカンマ区切りをタブ区切りにする。引用符で囲んだセル（中のカンマ・改行・"" を含む）を
// 正しく読む。TSV にはセルの中のタブや改行を表す決まった書き方がないので、それらは空白1個に置き換える。
func csvToTSV(input string) (string, error) {
	reader := csv.NewReader(strings.NewReader(strings.TrimPrefix(input, "\ufeff"))) // Excel が付ける BOM は捨てる
	reader.FieldsPerRecord = -1                                                     // 行ごとに列の数が違ってもよい
	reader.LazyQuotes = true                                                        // 引用符の使い方が多少おかしくても読む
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

// tableSize は TSV の行と列の数を「3 列 × 120 行」のように書く。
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
