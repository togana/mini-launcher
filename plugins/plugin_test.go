package plugins

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestFold(t *testing.T) {
	cases := map[string]string{
		"Safari":                   "safari",
		"  Visual   Studio\tCode ": "visual studio code",
		"ＳＡＦＡＲＩ　１２":                "safari 12",
		"めも":                       "メモ",
		"システム設定":                   "システム設定",
		"ｂａｓｅ６４ えんこーど":             "base64 エンコード",
		"":                         "",
	}
	for in, want := range cases {
		if got := Fold(in); got != want {
			t.Errorf("Fold(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestOneLineAndCutUTF8(t *testing.T) {
	cases := []struct {
		in    string
		limit int
		want  string
	}{
		{"hello", 10, "hello"},
		{"  a\n\tb   c  ", 10, "a b c"},
		{"abcdefghij", 10, "abcdefghij"},
		{"abcdefghijk", 10, "abcdefghij…"},
		{"あいうえお", 7, "あい…"}, // 文字の途中では切らない（1文字 3 バイト）
		{strings.Repeat("x", 1000), 10, "xxxxxxxxxx…"},
		{strings.Repeat(" ", 1000) + "tail", 10, "…"}, // 先頭の粗い切り取りで本文まで届かない場合
		{"", 10, ""},
	}
	for _, c := range cases {
		if got := OneLine(c.in, c.limit); got != c.want {
			t.Errorf("OneLine(%q, %d) = %q, want %q", c.in, c.limit, got, c.want)
		}
	}
	if got := CutUTF8("日本語", 4); got != "日" {
		t.Errorf("CutUTF8 = %q", got)
	}
	if got := CutUTF8("abc", 0); got != "" {
		t.Errorf("CutUTF8 = %q", got)
	}
}

func TestThousandsAndFileSize(t *testing.T) {
	numbers := map[int]string{0: "0", 7: "7", 999: "999", 1000: "1,000", 12345: "12,345", 1234567: "1,234,567", -1234: "-1,234"}
	for n, want := range numbers {
		if got := Thousands(n); got != want {
			t.Errorf("Thousands(%d) = %q, want %q", n, got, want)
		}
	}
	sizes := map[int64]string{
		0: "0 B", 1023: "1,023 B", 1024: "1 KB", 1536: "2 KB", 246784: "241 KB",
		1024 * 1024: "1.0 MB", 1024*1024 + 512*1024: "1.5 MB", 12*1024*1024 + 400*1024: "12.4 MB",
	}
	for n, want := range sizes {
		if got := FileSize(n); got != want {
			t.Errorf("FileSize(%d) = %q, want %q", n, got, want)
		}
	}
}

func TestURL(t *testing.T) {
	if got := URL("apps", "icon?path=%2FApplications%2FSafari.app"); got != "/plugin/apps/icon?path=%2FApplications%2FSafari.app" {
		t.Errorf("URL = %q", got)
	}
	if got := URL("clipboard", "/thumb/abc"); got != "/plugin/clipboard/thumb/abc" {
		t.Errorf("URL = %q", got)
	}
}

// 画面（frontend/app.js）が読む項目名。空の項目は送らない。
func TestItemJSON(t *testing.T) {
	full, _ := json.Marshal(Item{ID: "1", Title: "t", Subtitle: "s", Icon: "i", Thumb: "th", Glyph: "g", Time: time.Unix(0, 0).UTC()})
	if string(full) != `{"id":"1","title":"t","subtitle":"s","icon":"i","thumb":"th","glyph":"g","time":"1970-01-01T00:00:00Z"}` {
		t.Errorf("full item = %s", full)
	}
	minimal, _ := json.Marshal(Item{ID: "1", Title: "t", Weak: true}) // Weak は並べ替えに使うだけで、画面には送らない
	if string(minimal) != `{"id":"1","title":"t"}` {
		t.Errorf("minimal item = %s", minimal)
	}
	preview, _ := json.Marshal(Preview{Text: "x", Left: "l", Right: "r"})
	if string(preview) != `{"text":"x","left":"l","right":"r"}` {
		t.Errorf("preview = %s", preview)
	}
	option, _ := json.Marshal(Option{ID: "n", Label: "l", Value: 1, Default: 2, Choices: []Choice{{1, "one"}}})
	if string(option) != `{"id":"n","label":"l","value":1,"default":2,"choices":[{"value":1,"label":"one"}]}` {
		t.Errorf("option = %s", option)
	}
}

func TestMatch(t *testing.T) {
	names := []string{"base64", "エンコード", "b64", "v7", "id", "変換"}
	cases := []struct {
		words []string
		want  bool
	}{
		{[]string{"base64"}, true},
		{[]string{"bas"}, true},              // 3文字からは前方一致
		{[]string{"ba"}, false},              // 英数字の2文字では当たらない
		{[]string{"b"}, false},               //
		{[]string{"エン"}, true},               // かなは2文字から
		{[]string{"エ"}, false},               //
		{[]string{"変換"}, true},               //
		{[]string{"変"}, false},               //
		{[]string{"v7"}, true},               // 短くても、名前とちょうど同じなら当たる
		{[]string{"id"}, true},               //
		{[]string{"i"}, false},               //
		{[]string{"v"}, false},               //
		{[]string{"v70"}, false},             // 名前より長い語は当たらない
		{[]string{"ase64"}, false},           // 途中からの一致は見ない
		{[]string{"base64", "エンコ"}, true},    // すべての語が当たること
		{[]string{"エンコ", "bas", "v7"}, true}, // 順番は問わない
		{[]string{"base64", "デコード"}, false},  //
		{[]string{"base64", "ba"}, false},    //
		{[]string{"base64", "base64"}, true}, // 同じ語が2回あってもよい
		{nil, false},                         // 語がなければ当たらない
		{[]string{}, false},                  //
	}
	for _, c := range cases {
		if got := Match(names, c.words); got != c.want {
			t.Errorf("Match(names, %q) = %v, want %v", c.words, got, c.want)
		}
	}
	if Match(nil, []string{"base64"}) {
		t.Error("Match with no names must be false")
	}
}
