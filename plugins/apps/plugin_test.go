package apps

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"minilauncher/plugins"
)

type pluginFixture struct {
	*Plugin
	root     string
	opened   []string
	openErr  error
	iconReqs int
}

func newPluginFixture(t *testing.T) *pluginFixture {
	t.Helper()
	root := t.TempDir()
	for _, name := range []string{"Notes.app", "Safari.app", "A&B Tools.app"} {
		if err := os.MkdirAll(filepath.Join(root, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	f := &pluginFixture{root: root}
	f.Plugin = New(Config{
		Roots:     []string{root},
		UsageFile: filepath.Join(t.TempDir(), "usage.json"),
		DisplayName: func(p string) string {
			if filepath.Base(p) == "Notes.app" {
				return "メモ"
			}
			return ""
		},
		IconPNG: func(p string, px int) []byte {
			f.iconReqs++
			if strings.HasSuffix(p, "Safari.app") {
				return nil // アイコンが取れないアプリ
			}
			var buf bytes.Buffer
			png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, px, px)))
			return buf.Bytes()
		},
		Open: func(p string) error {
			if f.openErr != nil {
				return f.openErr
			}
			f.opened = append(f.opened, p)
			return nil
		},
		MaxResults: 10,
		IconPixels: 64,
	})
	f.Index.Rescan()
	return f
}

func TestPluginInfo(t *testing.T) {
	f := newPluginFixture(t)
	var _ plugins.Plugin = f.Plugin
	var _ plugins.Starter = f.Plugin
	var _ http.Handler = f.Plugin
	if info := f.Info(); info.ID != "apps" || info.Name == "" || info.Action != "開く" || info.Accepts == "" || info.Tab != nil {
		t.Errorf("Info() = %+v", info)
	}
}

func TestPluginSearch(t *testing.T) {
	f := newPluginFixture(t)
	if all := f.Search(""); len(all) != 3 {
		t.Fatalf("Search(\"\") returned %d items, want 3", len(all))
	}

	got := f.Search("notes")
	if len(got) != 1 || got[0].Title != "メモ" || got[0].Subtitle != "Notes" || got[0].ID != filepath.Join(f.root, "Notes.app") {
		t.Fatalf("Search(notes) = %+v", got)
	}
	// アイコンの URL からパスを正しく取り出せる（& や空白を含むパスでも）。
	tools := f.Search("a&b")[0]
	u, err := url.Parse(tools.Icon)
	if err != nil || u.Path != "/plugin/apps/icon" || u.Query().Get("path") != tools.ID {
		t.Errorf("icon URL %q does not round-trip to %q", tools.Icon, tools.ID)
	}
	// 表示名とファイル名が同じなら補足は出さない。
	if safari := f.Search("safari")[0]; safari.Subtitle != "" {
		t.Errorf("Safari subtitle = %q, want empty", safari.Subtitle)
	}
	if none := f.Search("zzz"); len(none) != 0 {
		t.Errorf("Search(zzz) = %+v, want nothing", none)
	}

	// 名前の先頭や単語の先頭に当たったものは普通の候補、途中や飛び飛びに当たっただけのものには
	// 「弱い」の印を付ける（ランチャーで、ほかの機能の候補より後ろに回る）。
	for query, want := range map[string][]string{
		"":      {"A&B Tools", "Safari", "メモ"},
		"saf":   {"Safari"},
		"tools": {"A&B Tools"},  // 単語の先頭
		"ab":    {"A&B Tools"},  // 頭文字
		"sfr":   {"Safari*"},    // 飛び飛び
		"ol":    {"A&B Tools*"}, // 途中
		"a":     {"A&B Tools", "Safari*"},
	} {
		var got []string
		for _, item := range f.Search(query) {
			title := item.Title
			if item.Weak {
				title += "*"
			}
			got = append(got, title)
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("Search(%q) = %v, want %v (* marks weak matches)", query, got, want)
		}
	}
}

func TestPluginRun(t *testing.T) {
	f := newPluginFixture(t)
	safari := filepath.Join(f.root, "Safari.app")

	// 一覧にないパスは開かない。
	if err := f.Run("/Applications/Evil.app"); err == nil || len(f.opened) != 0 {
		t.Fatalf("Run of an unlisted path: err=%v opened=%v", err, f.opened)
	}

	if err := f.Run(safari); err != nil {
		t.Fatal(err)
	}
	if len(f.opened) != 1 || f.opened[0] != safari {
		t.Fatalf("after Run: opened=%v", f.opened)
	}
	if first := f.Search("")[0]; first.ID != safari {
		t.Errorf("launched app is not ranked first: %+v", first)
	}

	// 起動に失敗したらエラーを返し、起動回数には数えない。
	f.openErr = errors.New("起動できませんでした")
	if err := f.Run(filepath.Join(f.root, "Notes.app")); err == nil {
		t.Error("failed Run returned no error")
	}
	if first := f.Search("")[0]; first.ID != safari {
		t.Errorf("a failed launch changed the ranking: %+v", first)
	}
}

func get(t *testing.T, h http.Handler, target string) (int, string, []byte) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	body, _ := io.ReadAll(rec.Result().Body)
	return rec.Code, rec.Header().Get("Content-Type"), body
}

func TestPluginIcons(t *testing.T) {
	f := newPluginFixture(t)
	// 本体（internal/backend）が "/plugin/apps" を外してから渡してくるのと同じ形にする。
	h := http.StripPrefix("/plugin/apps", f.Plugin)

	// 2回目はキャッシュから返す。
	notes := f.Search("notes")[0]
	for i := 0; i < 2; i++ {
		code, ctype, body := get(t, h, notes.Icon)
		cfg, err := png.DecodeConfig(bytes.NewReader(body))
		if code != 200 || ctype != "image/png" || err != nil || cfg.Width != 64 {
			t.Fatalf("GET icon: %d %s %v", code, ctype, err)
		}
	}
	if f.iconReqs != 1 {
		t.Errorf("icon was generated %d times, want 1", f.iconReqs)
	}
	// アイコンが取れないアプリ・一覧にないパス・ほかの URL は 404。
	for _, target := range []string{
		f.Search("safari")[0].Icon,
		"/plugin/apps/icon?path=" + url.QueryEscape("/etc/passwd"),
		"/plugin/apps/icon",
		"/plugin/apps/other?path=" + url.QueryEscape(notes.ID),
		"/plugin/apps/",
	} {
		if code, _, _ := get(t, h, target); code != 404 {
			t.Errorf("GET %s = %d, want 404", target, code)
		}
	}
}

func TestPluginStart(t *testing.T) {
	root := t.TempDir()
	os.MkdirAll(filepath.Join(root, "Late.app"), 0o755)
	p := New(Config{Roots: []string{root}, UsageFile: filepath.Join(t.TempDir(), "usage.json"), MaxResults: 10})

	// 起動時に裏で一覧を作り、終わったら知らせる。
	done := make(chan struct{})
	p.Start(context.Background(), func() { close(done) })
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Start never reported that the list is ready")
	}
	if got := p.Search("late"); len(got) != 1 || got[0].Title != "Late" {
		t.Errorf("Search after Start = %+v", got)
	}
}
