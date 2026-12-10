package clipboard

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"minilauncher/internal/settings"
	"minilauncher/plugins"
)

type pluginFixture struct {
	*Plugin
	pb         *fakePasteboard
	configPath string
	now        time.Time
	changes    int
}

// newPluginFixture は、偽のクリップボードと進められる時計をつないだプラグインを作る。
func newPluginFixture(t *testing.T, configPath string) *pluginFixture {
	t.Helper()
	if configPath == "" {
		configPath = filepath.Join(t.TempDir(), "settings.json")
	}
	f := &pluginFixture{pb: &fakePasteboard{front: "Safari"}, configPath: configPath, now: time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)}
	p, err := New(Config{
		Dir:               filepath.Join(t.TempDir(), "clipboard"),
		Settings:          settings.Open(configPath),
		Pasteboard:        f.pb,
		AppName:           "MiniLauncher",
		DefaultMaxEntries: 200,
		Hotkey:            "Ctrl+Option+V",
		MaxResults:        10,
		Now:               func() time.Time { return f.now },
	})
	if err != nil {
		t.Fatal(err)
	}
	p.changed = func() { f.changes++ }
	f.Plugin = p
	return f
}

func eq(t *testing.T, name string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

func TestPluginInfo(t *testing.T) {
	f := newPluginFixture(t, "")
	var _ plugins.Plugin = f.Plugin
	var _ plugins.Previewer = f.Plugin
	var _ plugins.Remover = f.Plugin
	var _ plugins.Starter = f.Plugin
	var _ plugins.Configurable = f.Plugin
	var _ plugins.Summarizer = f.Plugin
	var _ http.Handler = f.Plugin

	info := f.Info()
	if info.ID != "clipboard" || info.Name != "クリップボード履歴" || info.Action != "コピー" || info.Glyph == "" {
		t.Errorf("Info() = %+v", info)
	}
	if info.Tab == nil || info.Tab.Hotkey != "Ctrl+Option+V" || info.Tab.Placeholder == "" || info.Tab.Empty == "" {
		t.Errorf("Info().Tab = %+v", info.Tab)
	}
}

func TestPluginSearchAndPreview(t *testing.T) {
	f := newPluginFixture(t, "")
	long := strings.Repeat("あいうえお", 6000) // 9万バイト
	f.Store.AddText("func main() {\n\tfmt.Println(\"hi\")\n}\n", "Xcode")
	f.now = f.now.Add(time.Minute)
	f.Store.AddText(long, "")
	f.now = f.now.Add(time.Minute)
	shot := testPNG(t, 120, 80, color.White)
	f.Store.AddImage(shot, "Screenshot")

	items := f.Search("")
	if len(items) != 3 {
		t.Fatalf("Search returned %d items, want 3", len(items))
	}
	img, big, code := items[0], items[1], items[2]

	// 一覧: 画像は大きさと縮小画像、テキストは1行にまとめた冒頭。
	if img.Title != "画像 120 × 80" || img.Thumb != "/plugin/clipboard/thumb/"+img.ID || img.Glyph != "" || !img.Time.Equal(f.now) {
		t.Errorf("image item = %+v", img)
	}
	if code.Title != `func main() { fmt.Println("hi") }` || code.Thumb != "" || code.Glyph == "" || !code.Time.Equal(f.now.Add(-2*time.Minute)) {
		t.Errorf("code item = %+v", code)
	}
	if !strings.HasSuffix(big.Title, "…") || len(big.Title) > 310 || !utf8.ValidString(big.Title) {
		t.Errorf("long item: title is %d bytes", len(big.Title))
	}
	if got := f.Search("println"); len(got) != 1 || got[0].ID != code.ID {
		t.Errorf("Search(println) = %+v", got)
	}
	if none := f.Search("zzz"); len(none) != 0 {
		t.Errorf("Search(zzz) = %+v, want nothing", none)
	}

	// プレビュー: テキストは全文（長すぎる場合は途中まで）、画像は原寸の URL。下端にコピー元と大きさ。
	eq(t, "Preview(code)", mustPreview(t, f, code.ID), plugins.Preview{Text: "func main() {\n\tfmt.Println(\"hi\")\n}\n", Left: "Xcode からコピー", Right: "35 文字"})
	p := mustPreview(t, f, big.ID)
	if !utf8.ValidString(p.Text) || len(p.Text) > 20100 || !strings.HasSuffix(p.Text, "…（以下省略）") || p.Left != "" || p.Right != "30,000 文字" {
		t.Errorf("Preview(long): %d bytes, left %q, right %q", len(p.Text), p.Left, p.Right)
	}
	eq(t, "Preview(image)", mustPreview(t, f, img.ID), plugins.Preview{
		Image: "/plugin/clipboard/image/" + img.ID, Left: "Screenshot からコピー",
		Right: fmt.Sprintf("120 × 80、%s", plugins.FileSize(int64(len(shot)))),
	})
	if _, err := f.Preview("missing"); err == nil {
		t.Error("Preview(missing) returned no error")
	}
}

func mustPreview(t *testing.T, f *pluginFixture, id string) plugins.Preview {
	t.Helper()
	p, err := f.Preview(id)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestPluginRunAndRemove(t *testing.T) {
	f := newPluginFixture(t, "")
	f.Store.AddText("older", "")
	shot := testPNG(t, 30, 30, color.White)
	f.Store.AddImage(shot, "")
	items := f.Search("")
	img, older := items[0], items[1]

	// 選ぶとクリップボードに戻り、一覧の先頭に移る。
	if err := f.Run(older.ID); err != nil {
		t.Fatal(err)
	}
	if f.pb.text != "older" {
		t.Errorf("after Run(text): pasteboard = %q", f.pb.text)
	}
	if first := f.Search("")[0]; first.ID != older.ID {
		t.Errorf("copied entry was not moved to the top: %+v", first)
	}
	if err := f.Run(img.ID); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(f.pb.png, shot) {
		t.Errorf("after Run(image): %d bytes on pasteboard", len(f.pb.png))
	}
	if err := f.Run("missing"); err == nil {
		t.Error("Run(missing) returned no error")
	}

	if err := f.Remove(img.ID); err != nil {
		t.Fatal(err)
	}
	if err := f.Remove(img.ID); err == nil {
		t.Error("removing the same entry twice returned no error")
	}
	if got := f.Search(""); len(got) != 1 || got[0].ID != older.ID {
		t.Errorf("after Remove: %+v", got)
	}

	// すべて消去（メニューバーから）。画面にも知らせる。
	f.changes = 0
	f.Clear()
	eq(t, "after Clear", []int{len(f.Search("")), f.changes}, []int{0, 1})
}

// ほかのプラグイン（計算・変換など）に渡す、クリップボードの読み取り。
func TestPluginReadText(t *testing.T) {
	f := newPluginFixture(t, "")
	cases := []struct {
		name string
		info Contents
		text string
		want string
		ok   bool
	}{
		{"文字", Contents{HasString: true}, "hello", "hello", true},
		{"前後の空白や改行もそのまま返す", Contents{HasString: true}, " a,b\n", " a,b\n", true},
		{"文字に見た目用の画像が添えられている", Contents{HasString: true, HasRichText: true, HasImage: true}, "表のセル", "表のセル", true},
		{"何もない", Contents{}, "", "", false},
		{"画像だけ", Contents{HasImage: true}, "", "", false},
		{"文字の種類はあるが中身が空", Contents{HasString: true}, "", "", false},
		{"パスワードマネージャーの印つき", Contents{HasString: true, Concealed: true}, "hunter2", "", false},
	}
	for _, c := range cases {
		f.pb.copy(c.info, c.text, nil)
		reads := f.pb.reads
		text, ok := f.ReadText()
		if text != c.want || ok != c.ok {
			t.Errorf("%s: ReadText() = %q, %v; want %q, %v", c.name, text, ok, c.want, c.ok)
		}
		// 読んではいけない内容・文字がない内容は、中身を取りに行くこともしない。
		if !c.info.HasString || c.info.Concealed {
			eq(t, c.name+": pasteboard reads", f.pb.reads, reads)
		}
	}
	eq(t, "history after reading", len(f.Search("")), 0) // 読むだけでは履歴は増えない
}

// ほかのプラグインに渡す、クリップボードへの書き込み。
func TestPluginCopyText(t *testing.T) {
	f := newPluginFixture(t, "")

	// 起動直後（監視がまだ1回も確かめていない）でも、自分で書いた分を拾い直さない。
	if err := f.CopyText("1320"); err != nil {
		t.Fatal(err)
	}
	eq(t, "pasteboard", []any{f.pb.text, f.pb.writes}, []any{"1320", []string{"text:1320"}})
	eq(t, "changes", f.changes, 1)
	if f.Watcher.Poll() {
		t.Error("the watcher captured our own write again")
	}
	items := f.Search("")
	if len(items) != 1 || items[0].Title != "1320" {
		t.Fatalf("history after CopyText: %+v", items)
	}
	// コピー元は、最前面のアプリ（Safari）ではなくこのアプリ。
	eq(t, "source", mustPreview(t, f, items[0].ID).Left, "MiniLauncher からコピー")

	// ほかのアプリのコピーを挟んで、同じ文字をもう一度: 2件にならず、先頭に戻る。
	f.pb.copy(Contents{HasString: true}, "from another app", nil)
	if !f.Watcher.Poll() {
		t.Fatal("copy from another app was not captured")
	}
	f.now = f.now.Add(time.Minute)
	if err := f.CopyText("1320"); err != nil {
		t.Fatal(err)
	}
	items = f.Search("")
	eq(t, "titles", []string{items[0].Title, items[1].Title}, []string{"1320", "from another app"})
	eq(t, "count and time", []any{len(items), items[0].Time}, []any{2, f.now})
	if f.Watcher.Poll() {
		t.Error("the watcher captured our own write again")
	}

	// 履歴に残せない文字（大きすぎる・空白だけ）も、クリップボードには入る。画面への知らせは出さない。
	f.changes = 0
	huge := strings.Repeat("x", 1<<20+1)
	for _, text := range []string{huge, " \n"} {
		if err := f.CopyText(text); err != nil {
			t.Fatal(err)
		}
		if f.pb.text != text {
			t.Errorf("pasteboard does not hold the %d-byte text", len(text))
		}
		if f.Watcher.Poll() {
			t.Errorf("the watcher captured the %d-byte text", len(text))
		}
	}
	eq(t, "history and changes", []int{len(f.Search("")), f.changes}, []int{2, 0})

	// このあとの、ほかのアプリでのコピーは普通に拾う。
	f.pb.copy(Contents{HasString: true}, "next", nil)
	if !f.Watcher.Poll() || f.Search("")[0].Title != "next" {
		t.Error("a later copy from another app was not captured")
	}
	eq(t, "source of a normal copy", mustPreview(t, f, f.Search("")[0].ID).Left, "Safari からコピー")
}

func fetch(t *testing.T, h http.Handler, target string) (int, string, []byte) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	body, _ := io.ReadAll(rec.Result().Body)
	return rec.Code, rec.Header().Get("Content-Type"), body
}

func TestPluginImages(t *testing.T) {
	f := newPluginFixture(t, "")
	f.Store.AddText("text entry", "")
	big := testPNG(t, 480, 240, color.White)
	f.Store.AddImage(big, "")
	items := f.Search("")
	img, text := items[0], items[1]
	// 本体（internal/backend）が "/plugin/clipboard" を外してから渡してくるのと同じ形にする。
	h := http.StripPrefix("/plugin/clipboard", f.Plugin)

	// 原寸はそのまま、縮小版は小さくなっている。
	code, ctype, body := fetch(t, h, mustPreview(t, f, img.ID).Image)
	if code != 200 || ctype != "image/png" || !bytes.Equal(body, big) {
		t.Errorf("GET image: %d %s (%d bytes)", code, ctype, len(body))
	}
	code, _, body = fetch(t, h, img.Thumb)
	cfg, err := png.DecodeConfig(bytes.NewReader(body))
	if code != 200 || err != nil || cfg.Width != 240 || cfg.Height != 120 {
		t.Errorf("GET thumb: %d %v %dx%d", code, err, cfg.Width, cfg.Height)
	}
	// 縮小版がなければ原寸で代用する。
	os.Remove(f.Store.ThumbPath(img.ID))
	if code, _, body := fetch(t, h, img.Thumb); code != 200 || !bytes.Equal(body, big) {
		t.Errorf("GET thumb without thumb file: %d (%d bytes)", code, len(body))
	}

	// 画像でない id、存在しない id、パスをさかのぼろうとする id、ほかの URL では何も返さない。
	for _, target := range []string{
		"/plugin/clipboard/image/" + text.ID,
		"/plugin/clipboard/image/doesnotexist",
		"/plugin/clipboard/image/..%2F..%2Fhistory.json",
		"/plugin/clipboard/image/%2e%2e%2fhistory.json",
		"/plugin/clipboard/thumb/..",
		"/plugin/clipboard/thumb/../../history.json",
		"/plugin/clipboard/image/",
		"/plugin/clipboard/other/" + img.ID,
		"/plugin/clipboard/image/x/" + img.ID,
		"/plugin/clipboard/" + img.ID,
		"/plugin/clipboard/",
	} {
		if code, _, body := fetch(t, h, target); code == 200 {
			t.Errorf("GET %s = %d %q, want no content", target, code, body)
		}
	}
}

// lockedPasteboard は、監視の goroutine とテストの両方から触れる偽のクリップボード。
type lockedPasteboard struct {
	mu sync.Mutex
	fakePasteboard
}

func (l *lockedPasteboard) locked() func() { l.mu.Lock(); return l.mu.Unlock }

func (l *lockedPasteboard) ChangeCount() int64 {
	defer l.locked()()
	return l.fakePasteboard.ChangeCount()
}
func (l *lockedPasteboard) Contents() Contents {
	defer l.locked()()
	return l.fakePasteboard.Contents()
}
func (l *lockedPasteboard) ReadString() string {
	defer l.locked()()
	return l.fakePasteboard.ReadString()
}
func (l *lockedPasteboard) ReadImagePNG() []byte {
	defer l.locked()()
	return l.fakePasteboard.ReadImagePNG()
}
func (l *lockedPasteboard) ReadFilePaths() []string {
	defer l.locked()()
	return l.fakePasteboard.ReadFilePaths()
}
func (l *lockedPasteboard) FrontmostApp() string {
	defer l.locked()()
	return l.fakePasteboard.FrontmostApp()
}
func (l *lockedPasteboard) copyText(text string) {
	defer l.locked()()
	l.fakePasteboard.copy(Contents{HasString: true}, text, nil)
}

func TestPluginStartWatchesAndExpires(t *testing.T) {
	pb := &lockedPasteboard{}
	var clock atomic.Int64 // 現在時刻（Unix ナノ秒）
	clock.Store(time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC).UnixNano())
	p, err := New(Config{
		Dir:               filepath.Join(t.TempDir(), "clipboard"),
		Settings:          settings.Open(filepath.Join(t.TempDir(), "settings.json")),
		Pasteboard:        pb,
		DefaultMaxEntries: 200,
		DefaultKeepDays:   7,
		PollInterval:      5 * time.Millisecond,
		ExpireInterval:    5 * time.Millisecond,
		MaxResults:        10,
		Now:               func() time.Time { return time.Unix(0, clock.Load()) },
	})
	if err != nil {
		t.Fatal(err)
	}

	// 監視は、最初の1回でそのときの状態を覚えるだけ（起動前からあった内容は取り込まない）。
	// ここで済ませておき、このあとのコピーが確実に「起動後の変化」になるようにする。
	p.Watcher.Poll()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	changed := make(chan struct{}, 100)
	p.Start(ctx, func() { changed <- struct{}{} })
	wait := func(what string) {
		t.Helper()
		select {
		case <-changed:
		case <-time.After(5 * time.Second):
			t.Fatalf("no change was reported after %s", what)
		}
	}

	// ほかのアプリでのコピーを拾って、画面に知らせる。
	pb.copyText("copied in another app")
	wait("a copy")
	if got := p.Search(""); len(got) != 1 || got[0].Title != "copied in another app" {
		t.Errorf("Search after a copy = %+v", got)
	}
	// 期限（既定値の 7 日）を過ぎたら消して、画面に知らせる。
	clock.Add(int64(8 * 24 * time.Hour))
	wait("the entry expired")
	if got := p.Search(""); len(got) != 0 {
		t.Errorf("Search after expiry = %+v", got)
	}
}

func optionValues(options []plugins.Option) map[string]int {
	out := map[string]int{}
	for _, o := range options {
		out[o.ID] = o.Value
	}
	return out
}

func choiceLabels(o plugins.Option) []string {
	out := make([]string, len(o.Choices))
	for i, c := range o.Choices {
		out[i] = c.Label
	}
	return out
}

func TestPluginOptions(t *testing.T) {
	f := newPluginFixture(t, "")
	options := f.Options()
	eq(t, "option ids", []string{options[0].ID, options[1].ID}, []string{"maxEntries", "keepDays"})
	eq(t, "labels", []string{options[0].Label, options[1].Label}, []string{"履歴に残す件数", "履歴を残す期間"})
	eq(t, "values", optionValues(options), map[string]int{"maxEntries": 200, "keepDays": 0})
	eq(t, "defaults", []int{options[0].Default, options[1].Default}, []int{200, 0})
	eq(t, "entry choices", choiceLabels(options[0]), []string{"50 件", "100 件", "200 件", "500 件", "1,000 件"})
	eq(t, "day choices", choiceLabels(options[1]), []string{"1 日", "3 日", "7 日", "14 日", "30 日", "90 日", "180 日", "1 年", "無期限"})
	eq(t, "notes", []string{options[0].Note, options[1].Note}, []string{
		"この件数を超えると、古いものから消えます。", "日数では消しません。件数を超えた分だけ、古いものから消えます。",
	})
	if options[0].Glyph == "" || options[1].Glyph == "" {
		t.Error("options have no glyph")
	}
	// いまの値と既定値は、必ず選べる値の中にある（画面が ← → で隣の値に動けるように）。
	for _, o := range options {
		has := map[int]bool{}
		for _, c := range o.Choices {
			has[c.Value] = true
		}
		if !has[o.Value] || !has[o.Default] {
			t.Errorf("%s: value %d or default %d is not among the choices", o.ID, o.Value, o.Default)
		}
	}
	// 選べる値はどれも設定できる範囲に入っている。
	for _, n := range maxEntriesChoices {
		for _, d := range keepDaysChoices {
			if r := (retention{n, d}); !r.valid() {
				t.Errorf("choice %+v is not valid", r)
			}
		}
	}

	// 期間を決めると、説明もその値に合わせる。
	f.SetOption(optionKeepDays, 90, false)
	eq(t, "note for 90 days", f.Options()[1].Note, "最後にコピーしてから 90 日を過ぎた履歴は、自動で消えます。")
	f.SetOption(optionKeepDays, 365, false)
	eq(t, "note for a year", f.Options()[1].Note, "最後にコピーしてから 1 年を過ぎた履歴は、自動で消えます。")
}

// 設定ファイルを手で書き換えた値（選べる値にないもの）も、範囲内なら使える。
func TestPluginOptionsFromHandEditedFile(t *testing.T) {
	write := func(content string) *pluginFixture {
		t.Helper()
		path := filepath.Join(t.TempDir(), "settings.json")
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		return newPluginFixture(t, path)
	}

	f := write(`{"clipboard":{"maxEntries":300,"keepDays":45}}`)
	options := f.Options()
	eq(t, "values", optionValues(options), map[string]int{"maxEntries": 300, "keepDays": 45})
	eq(t, "entry choices", choiceLabels(options[0]), []string{"50 件", "100 件", "200 件", "300 件", "500 件", "1,000 件"})
	eq(t, "day choices", choiceLabels(options[1]), []string{"1 日", "3 日", "7 日", "14 日", "30 日", "45 日", "90 日", "180 日", "1 年", "無期限"})
	eq(t, "store limits", f.Store.Limits(), Limits{MaxEntries: 300, MaxAge: 45 * 24 * time.Hour})

	cases := []struct {
		name, content string
		want          map[string]int
	}{
		{"limits", fmt.Sprintf(`{"clipboard":{"maxEntries":%d,"keepDays":%d}}`, EntriesLimit, DaysLimit), map[string]int{"maxEntries": EntriesLimit, "keepDays": DaysLimit}},
		{"smallest", `{"clipboard":{"maxEntries":1,"keepDays":1}}`, map[string]int{"maxEntries": 1, "keepDays": 1}},
		{"only one number", `{"clipboard":{"keepDays":7}}`, map[string]int{"maxEntries": 200, "keepDays": 7}},
		{"explicit zero days", `{"clipboard":{"maxEntries":100,"keepDays":0}}`, map[string]int{"maxEntries": 100, "keepDays": 0}},
		// 範囲外・読めない値は、その項目だけ既定値にする。
		{"zero entries", `{"clipboard":{"maxEntries":0,"keepDays":7}}`, map[string]int{"maxEntries": 200, "keepDays": 7}},
		{"negative", `{"clipboard":{"maxEntries":-5,"keepDays":-1}}`, map[string]int{"maxEntries": 200, "keepDays": 0}},
		{"too large", fmt.Sprintf(`{"clipboard":{"maxEntries":%d,"keepDays":%d}}`, EntriesLimit+1, DaysLimit+1), map[string]int{"maxEntries": 200, "keepDays": 0}},
		{"huge", `{"clipboard":{"maxEntries":1e30,"keepDays":99999999999999999999}}`, map[string]int{"maxEntries": 200, "keepDays": 0}},
		{"wrong types", `{"clipboard":{"maxEntries":"many","keepDays":14}}`, map[string]int{"maxEntries": 200, "keepDays": 14}},
		{"not an object", `{"clipboard":7}`, map[string]int{"maxEntries": 200, "keepDays": 0}},
		{"broken file", `{"clipboard":{"maxEntries":500`, map[string]int{"maxEntries": 200, "keepDays": 0}},
	}
	for _, c := range cases {
		eq(t, c.name, optionValues(write(c.content).Options()), c.want)
	}
}

func TestPluginSetOption(t *testing.T) {
	f := newPluginFixture(t, "")
	for i := 1; i <= 3; i++ {
		f.Store.AddText(fmt.Sprint("old ", i), "")
	}
	f.now = f.now.Add(10 * 24 * time.Hour)
	for i := 1; i <= 60; i++ {
		f.Store.AddText(fmt.Sprint("new ", i), "")
	}
	saved := func() map[string]int {
		var got map[string]int
		settings.Open(f.configPath).Load("clipboard", &got)
		return got
	}
	set := func(id string, value int, confirmed bool) []any {
		warning, err := f.SetOption(id, value, confirmed)
		return []any{warning, err}
	}

	// 何も消えない変更は、そのまま反映して保存する。
	eq(t, "more entries", set("maxEntries", 500, false), []any{"", nil})
	eq(t, "30 days", set("keepDays", 30, false), []any{"", nil})
	eq(t, "saved", saved(), map[string]int{"maxEntries": 500, "keepDays": 30})
	eq(t, "store limits", f.Store.Limits(), Limits{MaxEntries: 500, MaxAge: 30 * 24 * time.Hour})
	eq(t, "options", optionValues(f.Options()), map[string]int{"maxEntries": 500, "keepDays": 30})
	eq(t, "changes reported", f.changes, 0)

	// 消える履歴がある変更は、確認が取れるまで何も変えずに、消える件数を知らせる。
	eq(t, "fewer entries, unconfirmed", set("maxEntries", 50, false), []any{"50 件にすると、古い 13 件が消えます。", nil})
	eq(t, "shorter period, unconfirmed", set("keepDays", 7, false), []any{"7 日にすると、それより古い 3 件が消えます。", nil})
	eq(t, "saved (unchanged)", saved(), map[string]int{"maxEntries": 500, "keepDays": 30})
	eq(t, "history (unchanged)", f.Store.Len(), 63)

	// 確認が取れたら消して反映する。消えたことは画面にも知らせる。
	eq(t, "shorter period, confirmed", set("keepDays", 7, true), []any{"", nil})
	eq(t, "fewer entries, confirmed", set("maxEntries", 50, true), []any{"", nil})
	eq(t, "history", f.Store.Len(), 50)
	eq(t, "saved", saved(), map[string]int{"maxEntries": 50, "keepDays": 7})
	eq(t, "changes reported", f.changes, 2)
	eq(t, "summary", strings.HasPrefix(f.Summary(), "クリップボード履歴 50 件・"), true)

	// 無期限（0）に戻せる。範囲外の値・知らない項目は断る。
	eq(t, "no time limit", set("keepDays", 0, false), []any{"", nil})
	for _, bad := range []struct {
		id    string
		value int
	}{{"maxEntries", 0}, {"maxEntries", -1}, {"maxEntries", EntriesLimit + 1}, {"keepDays", -1}, {"keepDays", DaysLimit + 1}, {"nope", 1}} {
		if warning, err := f.SetOption(bad.id, bad.value, true); err == nil || warning != "" {
			t.Errorf("SetOption(%s, %d) = %q, %v; want an error", bad.id, bad.value, warning, err)
		}
	}
	eq(t, "saved (after rejected values)", saved(), map[string]int{"maxEntries": 50, "keepDays": 0})
	eq(t, "history (after rejected values)", f.Store.Len(), 50)

	// 次回の起動でも同じ設定で始まる。
	f2 := newPluginFixture(t, f.configPath)
	eq(t, "after restart", optionValues(f2.Options()), map[string]int{"maxEntries": 50, "keepDays": 0})
	eq(t, "store limits after restart", f2.Store.Limits(), Limits{MaxEntries: 50})
}

func TestPluginSetOptionReportsSaveFailure(t *testing.T) {
	f := newPluginFixture(t, filepath.Join(t.TempDir(), "missing", "settings.json"))
	warning, err := f.SetOption("maxEntries", 100, false)
	if err == nil || !strings.Contains(err.Error(), "保存できませんでした") || warning != "" {
		t.Errorf("SetOption = %q, %v", warning, err)
	}
	// 保存はできなくても、動作と画面の表示は新しい値でそろっている。
	eq(t, "store limits", f.Store.Limits().MaxEntries, 100)
	eq(t, "options", optionValues(f.Options())["maxEntries"], 100)
}

func TestPluginSummary(t *testing.T) {
	f := newPluginFixture(t, "")
	eq(t, "empty", f.Summary(), "クリップボード履歴 0 件・0 B")
	f.Store.AddText("hello", "")
	f.Store.AddImage(testPNG(t, 64, 64, color.White), "")
	if got := f.Summary(); !strings.HasPrefix(got, "クリップボード履歴 2 件・") || strings.HasSuffix(got, "・0 B") {
		t.Errorf("Summary() = %q", got)
	}
}

// 設定ファイルの形（前の版と同じ場所・同じ名前で読み書きする）。
func TestPluginSettingsFormat(t *testing.T) {
	f := newPluginFixture(t, "")
	f.SetOption("maxEntries", 100, false)
	raw, _ := os.ReadFile(f.configPath)
	var file map[string]map[string]int
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	eq(t, "settings.json", file, map[string]map[string]int{"clipboard": {"maxEntries": 100, "keepDays": 0}})
}
