package settings

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
)

// limits は、プラグインが自分のセクションに使う構造体の例。
type limits struct {
	MaxEntries int `json:"maxEntries"`
	KeepDays   int `json:"keepDays"`
}

func write(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestOpenWithoutFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	f := Open(path)

	// 何も保存されていなければ、先に入れておいた既定値がそのまま残る。
	got := limits{MaxEntries: 200}
	f.Load("clipboard", &got)
	shortcuts := map[string]string{"launcher": "Option+Space"}
	f.Load("shortcuts", &shortcuts)
	if got != (limits{MaxEntries: 200}) || !reflect.DeepEqual(shortcuts, map[string]string{"launcher": "Option+Space"}) {
		t.Errorf("Load changed the defaults: %+v %v", got, shortcuts)
	}
	if _, err := os.Stat(path); err == nil {
		t.Error("Open created the file although nothing was saved")
	}
}

func TestLoadIsTolerant(t *testing.T) {
	cases := []struct {
		name, content string
		want          limits
	}{
		{"full", `{"clipboard":{"maxEntries":500,"keepDays":30}}`, limits{500, 30}},
		{"one field", `{"clipboard":{"keepDays":7}}`, limits{200, 7}},
		{"other sections only", `{"shortcuts":{"launcher":"Cmd+Space"},"calc":{"digits":8}}`, limits{200, 0}},
		// 型が違う項目は飛ばし、読める項目は使う。
		{"wrong type in one field", `{"clipboard":{"maxEntries":"many","keepDays":14}}`, limits{200, 14}},
		{"fraction", `{"clipboard":{"maxEntries":50.5,"keepDays":3}}`, limits{200, 3}},
		{"section is not an object", `{"clipboard":7}`, limits{200, 0}},
		{"section is null", `{"clipboard":null}`, limits{200, 0}},
		// ファイル全体が読めなければ、何も保存されていないのと同じ。
		{"broken", `{"clipboard":{"maxEntries":500`, limits{200, 0}},
		{"empty", ``, limits{200, 0}},
		{"null", `null`, limits{200, 0}},
		{"array", `[1,2]`, limits{200, 0}},
		// 範囲の確認はしない（使う側の仕事）。
		{"out of range", `{"clipboard":{"maxEntries":-5,"keepDays":99999}}`, limits{-5, 99999}},
	}
	for _, c := range cases {
		got := limits{MaxEntries: 200}
		Open(write(t, c.content)).Load("clipboard", &got)
		if got != c.want {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
		}
	}

	// map に読み込むときも、ファイルにないキーは残る。
	shortcuts := map[string]string{"launcher": "Option+Space", "clipboard": "Ctrl+Option+V"}
	Open(write(t, `{"shortcuts":{"launcher":"Cmd+Space","other":"Option+Z"}}`)).Load("shortcuts", &shortcuts)
	want := map[string]string{"launcher": "Cmd+Space", "clipboard": "Ctrl+Option+V", "other": "Option+Z"}
	if !reflect.DeepEqual(shortcuts, want) {
		t.Errorf("shortcuts = %v, want %v", shortcuts, want)
	}
}

func TestSaveAndReload(t *testing.T) {
	// ほかのプラグインの設定や、知らないセクションが入っているファイルから始める。
	path := write(t, `{"clipboard":{"maxEntries":500,"keepDays":30},"removed-plugin":{"x":[1,2,{"y":"z"}]}}`)
	f := Open(path)
	if err := f.Save("shortcuts", map[string]string{"launcher": "Cmd+Space"}); err != nil {
		t.Fatal(err)
	}
	if err := f.Save("clipboard", limits{MaxEntries: 100, KeepDays: 7}); err != nil {
		t.Fatal(err)
	}

	for _, file := range []*File{f, Open(path)} { // 保存した本人と、開き直したもの
		var got limits
		file.Load("clipboard", &got)
		shortcuts := map[string]string{}
		file.Load("shortcuts", &shortcuts)
		var unknown map[string]any
		file.Load("removed-plugin", &unknown)
		if got != (limits{100, 7}) || shortcuts["launcher"] != "Cmd+Space" || len(shortcuts) != 1 {
			t.Errorf("got %+v %v", got, shortcuts)
		}
		// 自分が知らないセクションも、消さずにそのまま残す。
		if fmt.Sprint(unknown) != "map[x:[1 2 map[y:z]]]" {
			t.Errorf("unknown section = %v", unknown)
		}
	}

	// 人が読める形で、本人だけが読める権限で保存する。書きかけのファイルは残さない。
	raw, _ := os.ReadFile(path)
	for _, part := range []string{"  \"shortcuts\": {\n    \"launcher\": \"Cmd+Space\"\n  }", `"maxEntries": 100`, `"keepDays": 7`} {
		if !strings.Contains(string(raw), part) {
			t.Errorf("file does not contain %q:\n%s", part, raw)
		}
	}
	if !strings.HasSuffix(string(raw), "}\n") {
		t.Errorf("file does not end with a newline: %q", raw)
	}
	if st, _ := os.Stat(path); st.Mode().Perm() != 0o600 {
		t.Errorf("mode = %v, want 0600", st.Mode().Perm())
	}
	files, _ := os.ReadDir(filepath.Dir(path))
	if len(files) != 1 {
		t.Errorf("unexpected files next to settings.json: %v", files)
	}
}

func TestSaveReportsFailure(t *testing.T) {
	// 置き場のフォルダがない → 保存できない。
	f := Open(filepath.Join(t.TempDir(), "missing", "settings.json"))
	if err := f.Save("clipboard", limits{MaxEntries: 100, KeepDays: 7}); err == nil {
		t.Fatal("no error although the file cannot be written")
	}
	// それでも、メモリ上の値は変わっている（すでに反映した動作と表示を合わせるため）。
	var got limits
	f.Load("clipboard", &got)
	if got != (limits{100, 7}) {
		t.Errorf("got %+v", got)
	}
	// JSON にできない値は、何も変えずに断る。
	if err := f.Save("clipboard", func() {}); err == nil {
		t.Error("no error for a value that cannot be encoded")
	}
	f.Load("clipboard", &got)
	if got != (limits{100, 7}) {
		t.Errorf("a failed Save changed the section: %+v", got)
	}
}

func TestConcurrentSaves(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	f := Open(path)
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if err := f.Save(fmt.Sprint("plugin", i), limits{MaxEntries: i}); err != nil {
				t.Error(err)
			}
			var got limits
			f.Load(fmt.Sprint("plugin", i), &got)
		}(i)
	}
	wg.Wait()
	// どの保存も失われず、ファイルにもすべて入っている。
	reopened := Open(path)
	for i := 0; i < 20; i++ {
		got := limits{MaxEntries: -1}
		reopened.Load(fmt.Sprint("plugin", i), &got)
		if got.MaxEntries != i {
			t.Errorf("plugin%d: MaxEntries = %d", i, got.MaxEntries)
		}
	}
}
