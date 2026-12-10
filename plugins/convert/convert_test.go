package convert

import (
	"errors"
	"reflect"
	"strings"
	"testing"

	"minilauncher/plugins"
)

func byID(t *testing.T, id string) Converter {
	t.Helper()
	for _, c := range converters {
		if c.ID == id {
			return c
		}
	}
	t.Fatalf("no converter %q", id)
	return Converter{}
}

func TestConverters(t *testing.T) {
	cases := []struct{ id, in, want string }{
		{"base64-encode", "hello", "aGVsbG8="},
		{"base64-encode", "日本語", "5pel5pys6Kqe"},
		{"base64-encode", "", ""},
		{"base64-decode", "aGVsbG8=", "hello"},
		{"base64-decode", "aGVsbG8", "hello"},
		{"base64-decode", "  aGVs\nbG8=\r\n", "hello"},
		{"base64-decode", "5pel5pys6Kqe", "日本語"},
		{"base64-decode", "Pz8-Pg", "??>>"},
		{"base64-decode", "Pz8+Pg==", "??>>"},
		{"base64-decode", "eyJhbGciOiJIUzI1NiJ9", `{"alg":"HS256"}`},

		{"url-encode", "a b&c=d/e?f", "a%20b%26c%3Dd%2Fe%3Ff"},
		{"url-encode", "日本語", "%E6%97%A5%E6%9C%AC%E8%AA%9E"},
		{"url-encode", "A-Z_a.z~0", "A-Z_a.z~0"},
		{"url-encode", "1+1", "1%2B1"},
		{"url-encode-whole", "https://example.com/検索?q=日本 語&lang=ja#見出し", "https://example.com/%E6%A4%9C%E7%B4%A2?q=%E6%97%A5%E6%9C%AC%20%E8%AA%9E&lang=ja#%E8%A6%8B%E5%87%BA%E3%81%97"},
		{"url-encode-whole", "https://example.com/a%20b?q=%E6%97%A5本", "https://example.com/a%20b?q=%E6%97%A5%E6%9C%AC"},
		{"url-encode-whole", "100% 50%z %4", "100%25%2050%25z%20%254"},
		{"url-encode-whole", "http://[::1]:8080/p;x=1,2?a=b+c&d=e*f!(g)'h'$@~", "http://[::1]:8080/p;x=1,2?a=b+c&d=e*f!(g)'h'$@~"},
		{"url-encode-whole", "  https://example.com/a\"b<c>{d}|e^f`g\\h\n", "https://example.com/a%22b%3Cc%3E%7Bd%7D%7Ce%5Ef%60g%5Ch"},
		{"url-encode-whole", "", ""},
		{"url-decode-whole", "https://example.com/%E6%A4%9C%E7%B4%A2?q=%E6%97%A5%E6%9C%AC%20%E8%AA%9E&lang=ja#%E8%A6%8B%E5%87%BA%E3%81%97", "https://example.com/検索?q=日本 語&lang=ja#見出し"},
		{"url-decode-whole", "https://example.com/c++?q=a+b%2Bc&path=x%2Fy%3Fz%26w%3d", "https://example.com/c++?q=a+b%2Bc&path=x%2Fy%3Fz%26w%3d"},
		{"url-decode-whole", "100%25 %zz %4 50%", "100% %zz %4 50%"},
		{"url-decode-whole", "%e6%97%a5%7E%41", "日~A"},
		{"url-decode-whole", "  https://example.com/%20\n", "https://example.com/ "},
		{"url-decode-whole", "", ""},
		{"url-decode", "a%20b%26c%3Dd", "a b&c=d"},
		{"url-decode", "https://example.com/?q=%E6%97%A5%E6%9C%AC&x=a+b", "https://example.com/?q=日本&x=a b"},
		{"url-decode", "1%2B1", "1+1"},
		{"url-decode", "already plain", "already plain"},

		{"html-escape", `<a href="x">Tom & 'Jerry'</a>`, "&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;"},
		{"html-escape", "&amp; は & のこと", "&amp;amp; は &amp; のこと"},
		{"html-unescape", "&lt;p&gt;Tom &amp; Jerry&nbsp;&copy; &#12354;&#x3044;&lt;/p&gt;", "<p>Tom & Jerry\u00a0© あい</p>"},
		{"html-unescape", "no entities", "no entities"},

		{"unicode-escape", "abc あ日本", `abc \u3042\u65e5\u672c`},
		{"unicode-escape", "😀", `\ud83d\ude00`},
		{"unicode-escape", "tab\tnewline\n", "tab\tnewline\n"},
		{"unicode-unescape", `abc \u3042\u65E5\u672c`, "abc あ日本"},
		{"unicode-unescape", `\ud83d\ude00 \U0001F600`, "😀 😀"},
		{"unicode-unescape", `{"name":"\u592a\u90ce","n":1}`, `{"name":"太郎","n":1}`},
		{"unicode-unescape", `\u304`, `\u304`},
		{"unicode-unescape", `\uzzzz \x41 C:\users`, `\uzzzz \x41 C:\users`},
		{"unicode-unescape", `\ud83d!`, `\ud83d!`},
		{"unicode-unescape", `\ude00\ud83d`, `\ude00\ud83d`},
		{"unicode-unescape", `\U99999999`, `\U99999999`},

		{"csv-tsv", "a,b,c\n1,2,3\n", "a\tb\tc\n1\t2\t3"},
		{"csv-tsv", "a,b,c\r\n1,2,3\r\n", "a\tb\tc\n1\t2\t3"},
		{"csv-tsv", `name,note` + "\n" + `"Smith, John","said ""hi"""`, "name\tnote\nSmith, John\tsaid \"hi\""},
		{"csv-tsv", "id,memo\n1,\"line1\nline2\"\n2,\"tab\there\"", "id\tmemo\n1\tline1 line2\n2\ttab here"},
		{"csv-tsv", "\uFEFF名前,年齢\n太郎,20", "名前\t年齢\n太郎\t20"},
		{"csv-tsv", "a,b\n1\n1,2,3", "a\tb\n1\n1\t2\t3"},
		{"csv-tsv", "a,,c\n,,", "a\t\tc\n\t\t"},
		{"csv-tsv", "single", "single"},
		{"csv-tsv", `a,b"c,d`, "a\tb\"c\td"},
	}
	for _, c := range cases {
		got, err := byID(t, c.id).Convert(c.in)
		if err != nil || got != c.want {
			t.Errorf("%s(%q) = %q, %v; want %q", c.id, c.in, got, err, c.want)
		}
	}

	failures := []struct{ id, in, want string }{
		{"base64-decode", "これは Base64 ではない", "Base64 として読めません"},
		{"base64-decode", "abc$", "Base64 として読めません"},
		{"base64-decode", "a", "Base64 として読めません"},
		{"base64-decode", "   ", "Base64 として読めません"},
		{"base64-decode", "aGVs bG8=", "Base64 として読めません"},
		{"base64-decode", "hello world", "Base64 として読めません"},
		{"base64-decode", "/9j/4AAQSkZJRg==", "中身が文字ではありません"},
		{"base64-decode", "helloworld", "中身が文字ではありません"},
		{"url-decode", "100%", "URL エンコードとして読めません"},
		{"url-decode", "%zz", "URL エンコードとして読めません"},
		{"url-decode", "%93%FA%96%7B", "文字になりません"},
		{"url-decode-whole", "https://example.com/?q=%93%FA%96%7B", "文字になりません"},
		{"csv-tsv", "", "CSV の行がありません"},
		{"csv-tsv", "\n\n", "CSV の行がありません"},
	}
	for _, c := range failures {
		got, err := byID(t, c.id).Convert(c.in)
		if err == nil || !strings.Contains(err.Error(), c.want) || !strings.HasSuffix(err.Error(), "。") {
			t.Errorf("%s(%q) = %q, %v; want an error containing %q", c.id, c.in, got, err, c.want)
		}
	}

	samples := []string{"", "hello", "a b+c&d=e/f?g#h%i", "日本語 と emoji 😀", "<tag attr=\"v\">'&'</tag>", "line1\nline2\ttab", `back\slash`}
	pairs := [][2]string{{"base64-encode", "base64-decode"}, {"url-encode", "url-decode"}, {"url-encode-whole", "url-decode-whole"}, {"html-escape", "html-unescape"}, {"unicode-escape", "unicode-unescape"}}
	for _, pair := range pairs {
		for _, sample := range samples {
			if pair[0] == "base64-encode" && sample == "" {
				continue
			}
			encoded, _ := byID(t, pair[0]).Convert(sample)
			decoded, err := byID(t, pair[1]).Convert(encoded)
			if err != nil || decoded != sample {
				t.Errorf("%s then %s: %q → %q → %q, %v", pair[0], pair[1], sample, encoded, decoded, err)
			}
		}
	}
}

func TestURLEncodeWholeTwiceIsOnce(t *testing.T) {
	samples := []string{"hello", "a b+c&d=e/f?g#h%i", "日本語 と emoji 😀", "<tag attr=\"v\">'&'</tag>", "100%", "%E6%97%A5本", `back\slash`}
	for _, sample := range samples {
		once, _ := urlEncodeWhole(sample)
		if twice, _ := urlEncodeWhole(once); twice != once {
			t.Errorf("%q: once %q, twice %q", sample, once, twice)
		}
	}
}

func TestTableSize(t *testing.T) {
	cases := map[string]string{
		"a\tb\tc\n1\t2\t3": "3 列 × 2 行",
		"single":           "1 列 × 1 行",
		"a\tb\n1\n1\t2\t3": "3 列 × 3 行",
	}
	for in, want := range cases {
		if got := tableSize(in); got != want {
			t.Errorf("tableSize(%q) = %q, want %q", in, got, want)
		}
	}
	if got := tableSize(strings.Repeat("x\n", 1499) + "x"); got != "1 列 × 1,500 行" {
		t.Errorf("tableSize = %q", got)
	}
}

func TestConverterTable(t *testing.T) {
	seen := map[string]bool{}
	for _, c := range converters {
		if c.ID == "" || c.Name == "" || c.Convert == nil || seen[c.ID] || strings.ContainsAny(c.ID, "\n ") {
			t.Errorf("bad converter: %+v", c.ID)
		}
		seen[c.ID] = true
		for _, k := range c.Keywords {
			if k != plugins.Fold(k) || strings.Contains(k, " ") {
				t.Errorf("%s: keyword %q must be a single word in lower case (or katakana)", c.ID, k)
			}
		}
	}
}

type fixture struct {
	*Plugin
	clipboard string
	readable  bool
	reads     int
	writeErr  error
}

func newFixture() *fixture {
	f := &fixture{readable: true}
	f.Plugin = New(
		func() (string, bool) { f.reads++; return f.clipboard, f.readable && f.clipboard != "" },
		func(text string) error {
			if f.writeErr != nil {
				return f.writeErr
			}
			f.clipboard = text
			return nil
		},
	)
	return f
}

func titles(items []plugins.Item) []string {
	if len(items) == 0 {
		return nil
	}
	out := make([]string, len(items))
	for i, it := range items {
		out[i] = it.Title
	}
	return out
}

func TestSearchByName(t *testing.T) {
	f := newFixture()
	var _ plugins.Plugin = f.Plugin
	if info := f.Info(); info.ID != "convert" || info.Tab != nil || info.Accepts == "" || info.Action == "" {
		t.Errorf("Info() = %+v", info)
	}

	all := []string{"Base64 エンコード", "Base64 デコード", "URL エンコード", "URL デコード", "URL エンコード（全体）", "URL デコード（全体）", "HTML エスケープ", "HTML アンエスケープ", "Unicode エスケープ", "Unicode アンエスケープ", "CSV → TSV"}
	cases := []struct {
		query string
		want  []string
	}{
		{"base64", all[0:2]},
		{"Base64", all[0:2]},
		{"ｂａｓｅ６４", all[0:2]},
		{"b64", all[0:2]},
		{"bas", all[0:2]},
		{"url", all[2:6]},
		{"uri", all[4:6]},
		{"全体", all[4:6]},
		{"url 全体", all[4:6]},
		{"url enc", []string{all[2], all[4]}},
		{"uri dec", all[5:6]},
		{"html", all[6:8]},
		{"unicode", all[8:10]},
		{"ゆにこーど", all[8:10]},
		{"csv", all[10:]},
		{"tsv", all[10:]},
		{"csv2tsv", all[10:]},
		{"csv tsv", all[10:]},
		{"タブ", all[10:]},
		{"encode", []string{all[0], all[2], all[4], all[6], all[8]}},
		{"エンコード", []string{all[0], all[2], all[4], all[6], all[8]}},
		{"えんこ", []string{all[0], all[2], all[4], all[6], all[8]}},
		{"decode", []string{all[1], all[3], all[5], all[7], all[9]}},
		{"デコード", []string{all[1], all[3], all[5], all[7], all[9]}},
		{"エスケープ", []string{all[6], all[8]}},
		{"アンエスケープ", []string{all[7], all[9]}},
		{"base64 encode", all[0:1]},
		{"デコード url", []string{all[3], all[5]}},
		{"  url   dec  ", []string{all[3], all[5]}},
		{"", nil},
		{"   ", nil},
		{"safari", nil},
		{"b", nil},
		{"ba", nil},
		{"変", nil},
		{"base65", nil},
		{"64", nil},
	}
	known := func(titles []string) []string {
		var out []string
		for _, title := range titles {
			for _, name := range all {
				if title == name {
					out = append(out, title)
				}
			}
		}
		return out
	}
	for _, c := range cases {
		if got := known(titles(f.Search(c.query))); !reflect.DeepEqual(got, c.want) {
			t.Errorf("Search(%q) = %v, want %v", c.query, got, c.want)
		}
	}
	var everything []string
	for _, c := range converters {
		everything = append(everything, c.Name)
	}
	if got := known(everything); !reflect.DeepEqual(got, all) {
		t.Errorf("converters = %v, want %v (in this order)", got, all)
	}
	for _, q := range []string{"変換", "へんかん", "へん", "ヘンカン"} {
		if got := titles(f.Search(q)); !reflect.DeepEqual(got, everything) {
			t.Errorf("Search(%q) = %v, want every converter", q, got)
		}
	}
	if got := known(titles(f.Search("変換 base64"))); !reflect.DeepEqual(got, all[0:2]) {
		t.Errorf("Search(変換 base64) = %v", got)
	}

	added := Converter{ID: "test-reverse", Name: "テスト用 さかさま", Keywords: []string{"reverse"}, Convert: func(s string) (string, error) {
		runes := []rune(s)
		for i, j := 0, len(runes)-1; i < j; i, j = i+1, j-1 {
			runes[i], runes[j] = runes[j], runes[i]
		}
		return string(runes), nil
	}}
	extended := newFixture()
	extended.converters = append(append([]Converter{}, converters...), added)
	extended.clipboard = "abc"
	for _, q := range []string{"rev", "さかさま", "テスト用", "reverse さか"} {
		if got := titles(extended.Search(q)); !reflect.DeepEqual(got, []string{added.Name}) {
			t.Errorf("with an added converter: Search(%q) = %v", q, got)
		}
	}
	if got := titles(extended.Search("変換")); !reflect.DeepEqual(got, append(append([]string{}, everything...), added.Name)) {
		t.Errorf("with an added converter: Search(変換) = %v", got)
	}
	if items := extended.Search("reverse"); len(items) != 1 || items[0].Subtitle != "クリップボード → cba" {
		t.Errorf("with an added converter: %+v", items)
	}
	if err := extended.Run("test-reverse", ""); err != nil || extended.clipboard != "cba" {
		t.Errorf("Run(added converter): err=%v clipboard=%q", err, extended.clipboard)
	}

	f.reads = 0
	for _, q := range []string{"", "safari", "ba", "1+1", "s", "sa", "saf"} {
		f.Search(q)
	}
	if f.reads != 0 {
		t.Errorf("the clipboard was read %d times for queries that match no converter", f.reads)
	}
}

func TestSearchShowsResultOfClipboard(t *testing.T) {
	f := newFixture()
	f.clipboard = "hello world"
	items := f.Search("base64")
	want := []plugins.Item{
		{ID: "base64-encode", Title: "Base64 エンコード", Subtitle: "クリップボード → aGVsbG8gd29ybGQ=", Glyph: glyph},
		{ID: "base64-decode", Title: "Base64 デコード", Subtitle: "Base64 として読めません", Glyph: glyph},
	}
	if !reflect.DeepEqual(items, want) {
		t.Errorf("Search = %+v, want %+v", items, want)
	}
	if f.reads != 1 {
		t.Errorf("the clipboard was read %d times for one search, want 1", f.reads)
	}

	f.clipboard = "a,b,c\n1,2,3\n4,5,6"
	if got := f.Search("csv")[0].Subtitle; got != "クリップボード → 3 列 × 3 行" {
		t.Errorf("csv subtitle = %q", got)
	}
	f.clipboard = strings.Repeat("あいうえお\n", 100)
	if got := f.Search("url enc")[0].Subtitle; len(got) > 260 || !strings.HasSuffix(got, "…") || strings.Contains(got, "\n") {
		t.Errorf("long subtitle = %q", got)
	}

	f.clipboard = ""
	if got := f.Search("base64")[0].Subtitle; got != "クリップボードに文字がありません" {
		t.Errorf("subtitle without text = %q", got)
	}
	f.clipboard, f.readable = "secret", false
	if got := f.Search("base64")[0].Subtitle; got != "クリップボードに文字がありません" {
		t.Errorf("subtitle for unreadable content = %q", got)
	}

	f.readable = true
	f.clipboard = strings.Repeat("x", maxPreview+1)
	if got := f.Search("base64")[0].Subtitle; got != "クリップボードの 256 KB を変換します" {
		t.Errorf("subtitle for large content = %q", got)
	}
	f.clipboard = strings.Repeat("x", maxInput+1)
	if got := f.Search("base64")[0].Subtitle; got != "大きすぎて変換できません（8.0 MB）" {
		t.Errorf("subtitle for huge content = %q", got)
	}
}

func TestSearchWithTypedText(t *testing.T) {
	f := newFixture()
	f.clipboard = "from clipboard"

	items := f.Search("b64 Hello  World")
	want := []plugins.Item{
		{ID: "base64-encode", Title: "Base64 エンコード", Subtitle: "→ SGVsbG8gIFdvcmxk", Glyph: glyph, Data: "Hello  World"},
		{ID: "base64-decode", Title: "Base64 デコード", Subtitle: "Base64 として読めません", Glyph: glyph, Data: "Hello  World"},
	}
	if !reflect.DeepEqual(items, want) {
		t.Errorf("Search = %+v, want %+v", items, want)
	}
	if f.reads != 0 {
		t.Error("the clipboard was read although the text was typed")
	}

	cases := []struct{ query, id, typed, subtitle string }{
		{"url https://example.com/a b?q=日本", "url-encode", "https://example.com/a b?q=日本", "→ https%3A%2F%2Fexample.com%2Fa%20b%3Fq%3D%E6%97%A5%E6%9C%AC"},
		{"  base64   aGVsbG8=  ", "base64-encode", "aGVsbG8=", "→ YUdWc2JHOD0="},
		{"ｂ６４　ＡＢＣ", "base64-encode", "ＡＢＣ", "→ 77yh77yi77yj"},
		{"unicode あ", "unicode-escape", "あ", `→ \u3042`},
		{"b64 url", "base64-encode", "url", "→ dXJs"},
		{"uri https://example.com/a b?q=日本", "url-encode-whole", "https://example.com/a b?q=日本", "→ https://example.com/a%20b?q=%E6%97%A5%E6%9C%AC"},
	}
	for _, c := range cases {
		items := f.Search(c.query)
		if len(items) == 0 || items[0].ID != c.id || items[0].Data != c.typed || items[0].Subtitle != c.subtitle {
			t.Errorf("Search(%q)[0] = %+v, want id %q data %q subtitle %q", c.query, items, c.id, c.typed, c.subtitle)
		}
	}
	for _, q := range []string{"visual studio", "hello base64x", "ba hello"} {
		if items := f.Search(q); items != nil {
			t.Errorf("Search(%q) = %+v, want nil", q, items)
		}
	}
}

func TestRun(t *testing.T) {
	f := newFixture()

	f.clipboard = "name,age\n太郎,20"
	if err := f.Run("csv-tsv", ""); err != nil {
		t.Fatal(err)
	}
	if f.clipboard != "name\tage\n太郎\t20" {
		t.Errorf("clipboard = %q", f.clipboard)
	}
	if err := f.Run("base64-encode", ""); err != nil {
		t.Fatal(err)
	}
	if err := f.Run("base64-decode", ""); err != nil || f.clipboard != "name\tage\n太郎\t20" {
		t.Errorf("after encode and decode: %q, %v", f.clipboard, err)
	}

	row := f.Search("b64 Hello  World")[0]
	if err := f.Run(row.ID, row.Data); err != nil || f.clipboard != "SGVsbG8gIFdvcmxk" {
		t.Errorf("typed text: %q, %v", f.clipboard, err)
	}

	f.clipboard = "not base64!"
	failures := []struct{ id, typed, want string }{
		{"base64-decode", "", "Base64 として読めません。"},
		{"no-such-converter", "", "その変換はありません。"},
		{"", "", "その変換はありません。"},
		{"url-decode", "100%", "URL エンコードとして読めません"},
	}
	for _, c := range failures {
		err := f.Run(c.id, c.typed)
		if err == nil || !strings.Contains(err.Error(), c.want) || f.clipboard != "not base64!" {
			t.Errorf("Run(%q) = %v (clipboard %q), want an error containing %q", c.id, err, f.clipboard, c.want)
		}
	}
	f.clipboard = ""
	if err := f.Run("base64-encode", ""); err == nil || !strings.Contains(err.Error(), "クリップボードに変換できる文字がありません") {
		t.Errorf("Run with an empty clipboard = %v", err)
	}
	f.clipboard = strings.Repeat("x", maxInput+1)
	if err := f.Run("base64-encode", ""); err == nil || !strings.Contains(err.Error(), "大きすぎて") || len(f.clipboard) != maxInput+1 {
		t.Errorf("Run with a huge clipboard = %v", err)
	}
	f.clipboard = strings.Repeat("a,b\n", maxPreview/4+1)
	if err := f.Run("csv-tsv", ""); err != nil || !strings.HasPrefix(f.clipboard, "a\tb\na\tb\n") {
		t.Errorf("Run with a large clipboard: %v", err)
	}
	f.clipboard, f.writeErr = "x", errors.New("クリップボードに書き込めませんでした。")
	if err := f.Run("base64-encode", ""); err != f.writeErr {
		t.Errorf("Run = %v, want the write error", err)
	}
}
