package backend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"

	"minilauncher/internal/hotkeys"
	"minilauncher/internal/settings"
	"minilauncher/plugins"
)

type fakePlugin struct {
	info   plugins.Info
	search func(query string) []plugins.Item
	ran    []string
	runErr error
}

func (f *fakePlugin) Info() plugins.Info { return f.info }
func (f *fakePlugin) Search(query string) []plugins.Item {
	if f.search == nil {
		return nil
	}
	return f.search(query)
}
func (f *fakePlugin) Run(id, data string) error {
	if f.runErr != nil {
		return f.runErr
	}
	if data != "" {
		id += "+" + data
	}
	f.ran = append(f.ran, id)
	return nil
}

type fullPlugin struct {
	fakePlugin
	removed []string
	value   int
	started func()
	cleared int
}

func (f *fullPlugin) Clear() {
	if f.info.ID == "notes" {
		panic("broken notes")
	}
	f.cleared++
}

func (f *fullPlugin) Preview(id string) (plugins.Preview, error) {
	if id == "missing" {
		return plugins.Preview{}, errors.New("見つかりません")
	}
	return plugins.Preview{Text: "preview of " + id, Left: "left", Right: "right"}, nil
}
func (f *fullPlugin) Remove(id string) error { f.removed = append(f.removed, id); return nil }
func (f *fullPlugin) Start(_ context.Context, changed func()) {
	f.started = changed
}
func (f *fullPlugin) Options() []plugins.Option {
	return []plugins.Option{{
		ID: "size", Label: "大きさ", Value: f.value, Default: 10,
		Choices: []plugins.Choice{{Value: 5, Label: "小"}, {Value: 10, Label: "中"}, {Value: 20, Label: "大"}},
		Note:    "説明",
	}}
}
func (f *fullPlugin) SetOption(id string, value int, confirmed bool) (string, error) {
	switch {
	case id != "size":
		return "", errors.New("その設定項目はありません。")
	case value < f.value && !confirmed:
		return fmt.Sprintf("%d にすると、いくつか消えます。", value), nil
	}
	f.value = value
	return "", nil
}
func (f *fullPlugin) Summary() string { return fmt.Sprintf("%s: %d", f.info.Name, f.value) }
func (f *fullPlugin) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	_, _ = io.WriteString(w, f.info.ID+" serves "+r.URL.Path+"?"+r.URL.RawQuery)
}

func items(prefix string, n int) []plugins.Item {
	out := make([]plugins.Item, n)
	for i := range out {
		out[i] = plugins.Item{ID: fmt.Sprint(prefix, i+1), Title: fmt.Sprint(prefix, " ", i+1)}
	}
	return out
}

type fixture struct {
	*Backend
	calc, apps *fakePlugin
	clip       *fullPlugin
	notes      *fullPlugin
	hidden     int
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{
		calc: &fakePlugin{
			info: plugins.Info{ID: "calc", Name: "計算", Action: "コピー", Accepts: "計算式"},
			search: func(q string) []plugins.Item {
				if q == "1+1" {
					return []plugins.Item{{ID: "2", Title: "2", Subtitle: "1 + 1", Glyph: "M0 0"}}
				}
				return nil
			},
		},
		apps: &fakePlugin{
			info: plugins.Info{ID: "apps", Name: "アプリ", Action: "開く", Accepts: "アプリ名"},
			search: func(q string) []plugins.Item {
				if q == "none" {
					return nil
				}
				return items("app", 3)
			},
		},
		clip: &fullPlugin{value: 10, fakePlugin: fakePlugin{
			info: plugins.Info{ID: "clipboard", Name: "クリップボード履歴", Glyph: "M1 1", Action: "コピー",
				Tab: &plugins.Tab{Placeholder: "履歴を検索", Empty: "まだ履歴がありません。", Hotkey: "Ctrl+Option+V"}},
			search: func(q string) []plugins.Item { return items("clip", 2) },
		}},
		notes: &fullPlugin{value: 20, fakePlugin: fakePlugin{
			info: plugins.Info{ID: "notes", Name: "メモ", Action: "開く", Tab: &plugins.Tab{Placeholder: "メモを検索"}},
		}},
	}
	b, err := New([]plugins.Plugin{f.calc, f.apps, f.clip, f.notes})
	if err != nil {
		t.Fatal(err)
	}
	b.HideWindow = func() { f.hidden++ }
	f.Backend = b
	return f
}

func eq(t *testing.T, name string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s = %+v, want %+v", name, got, want)
	}
}

func TestNewChecksIDs(t *testing.T) {
	named := func(id, name string) plugins.Plugin { return &fakePlugin{info: plugins.Info{ID: id, Name: name}} }
	bad := map[string][]plugins.Plugin{
		"正しくありません":    {named("Calc", "x")},
		"正しくありません ":   {named("", "x")},
		"正しくありません  ":  {named("my plugin", "x")},
		"正しくありません   ": {named("1st", "x")},
		"本体が使っている":    {named("launcher", "x")},
		"本体が使っている ":   {named("settings", "x")},
		"本体が使っている  ":  {named("shortcuts", "x")},
		"重なっています":     {named("calc", "x"), named("apps", "y"), named("calc", "z")},
		"名前":          {named("calc", "")},
	}
	for want, list := range bad {
		if _, err := New(list); err == nil || !strings.Contains(err.Error(), strings.TrimSpace(want)) {
			t.Errorf("New(%q...) = %v, want an error containing %q", list[0].Info().ID, err, strings.TrimSpace(want))
		}
	}
	if _, err := New([]plugins.Plugin{named("calc", "計算"), named("web-search2", "検索")}); err != nil {
		t.Errorf("valid plugins were rejected: %v", err)
	}
	if b, err := New(nil); err != nil || len(b.Views()) != 1 {
		t.Errorf("New without plugins: %v", err)
	}
}

func TestViews(t *testing.T) {
	f := newFixture(t)
	eq(t, "views", f.Views(), []View{
		{ID: "launcher", Name: "ランチャー", Glyph: glyphLauncher, Placeholder: "計算式、アプリ名を入力"},
		{ID: "clipboard", Name: "クリップボード履歴", Glyph: "M1 1", Placeholder: "履歴を検索", Empty: "まだ履歴がありません。", Preview: true, Removable: true},
		{ID: "notes", Name: "メモ", Placeholder: "メモを検索", Preview: true, Removable: true},
	})

	b, _ := New([]plugins.Plugin{&fakePlugin{info: plugins.Info{ID: "x", Name: "X"}}})
	eq(t, "placeholder without Accepts", b.Views()[0].Placeholder, "検索")
	b, _ = New([]plugins.Plugin{&fakePlugin{info: plugins.Info{ID: "x", Name: "X", Tab: &plugins.Tab{}}}})
	eq(t, "plain tab", b.Views()[1], View{ID: "x", Name: "X"})

	raw, _ := json.Marshal(f.Views()[1])
	eq(t, "JSON", string(raw), `{"id":"clipboard","name":"クリップボード履歴","glyph":"M1 1","placeholder":"履歴を検索","empty":"まだ履歴がありません。","preview":true,"removable":true}`)
}

func rowIDs(rows []Row) []string {
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = r.Plugin + "/" + r.ID
	}
	return out
}

func TestSearch(t *testing.T) {
	f := newFixture(t)

	eq(t, "launcher", rowIDs(f.Search("launcher", "1+1")), []string{"calc/2", "apps/app1", "apps/app2", "apps/app3"})
	eq(t, "launcher without calc result", rowIDs(f.Search("launcher", "saf")), []string{"apps/app1", "apps/app2", "apps/app3"})
	first := f.Search("launcher", "1+1")[0]
	eq(t, "calc row", first, Row{Item: plugins.Item{ID: "2", Title: "2", Subtitle: "1 + 1", Glyph: "M0 0"}, Plugin: "calc", Action: "コピー"})
	eq(t, "apps row action", f.Search("launcher", "")[0].Action, "開く")

	eq(t, "clipboard tab", rowIDs(f.Search("clipboard", "")), []string{"clipboard/clip1", "clipboard/clip2"})
	eq(t, "tab without results", rowIDs(f.Search("notes", "x")), []string{})

	for _, c := range [][2]string{{"launcher", "none"}, {"nope", "1+1"}, {"", "1+1"}, {"settings", "1+1"}, {"calc", "1+1"}} {
		raw, _ := json.Marshal(f.Search(c[0], c[1]))
		if string(raw) != "[]" {
			t.Errorf("Search(%q, %q) = %s, want []", c[0], c[1], raw)
		}
	}

	f.MaxResults = 2
	eq(t, "capped", rowIDs(f.Search("launcher", "1+1")), []string{"calc/2", "apps/app1"})

	raw, _ := json.Marshal(first)
	eq(t, "JSON", string(raw), `{"id":"2","title":"2","subtitle":"1 + 1","glyph":"M0 0","plugin":"calc","action":"コピー"}`)
}

func TestSearchPutsWeakMatchesLast(t *testing.T) {
	item := func(id string, weak bool) plugins.Item { return plugins.Item{ID: id, Title: id, Weak: weak} }
	launcher := func(id string, found ...plugins.Item) *fakePlugin {
		return &fakePlugin{info: plugins.Info{ID: id, Name: id}, search: func(string) []plugins.Item { return found }}
	}
	tab := launcher("tab", item("t1", true), item("t2", false), item("t3", true))
	tab.info.Tab = &plugins.Tab{}
	b, err := New([]plugins.Plugin{
		launcher("apps", item("exact", false), item("prefix", false), item("fuzzy1", true), item("fuzzy2", true)),
		launcher("convert", item("c1", false)),
		launcher("empty"),
		launcher("ids", item("i1", false), item("i2", false)),
		launcher("loose", item("l1", true)),
		tab,
	})
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "strong first", rowIDs(b.Search("launcher", "q")), []string{
		"apps/exact", "apps/prefix", "convert/c1", "ids/i1", "ids/i2",
		"apps/fuzzy1", "apps/fuzzy2", "loose/l1",
	})
	b.MaxResults = 6
	eq(t, "capped", rowIDs(b.Search("launcher", "q")), []string{"apps/exact", "apps/prefix", "convert/c1", "ids/i1", "ids/i2", "apps/fuzzy1"})
	b.MaxResults = 3
	eq(t, "capped inside the strong ones", rowIDs(b.Search("launcher", "q")), []string{"apps/exact", "apps/prefix", "convert/c1"})
	b.MaxResults = 60
	eq(t, "tab", rowIDs(b.Search("tab", "q")), []string{"tab/t2", "tab/t1", "tab/t3"})
	only, err := New([]plugins.Plugin{launcher("loose", item("l1", true))})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(only.Search("launcher", "q"))
	eq(t, "weak only, as JSON", string(raw), `[{"id":"l1","title":"l1","plugin":"loose","action":""}]`)
}

func TestRunPreviewRemove(t *testing.T) {
	f := newFixture(t)

	eq(t, "Run", f.Run("apps", "app2", ""), error(nil))
	eq(t, "Run with data", f.Run("apps", "app3", "shown"), error(nil))
	eq(t, "ran", f.apps.ran, []string{"app2", "app3+shown"})
	f.apps.runErr = errors.New("起動できませんでした")
	eq(t, "Run error", f.Run("apps", "app1", ""), f.apps.runErr)
	if err := f.Run("nope", "x", ""); err == nil {
		t.Error("Run of an unknown plugin returned no error")
	}
	eq(t, "hidden after Run", f.hidden, 0)

	p, err := f.Preview("clipboard", "clip1")
	eq(t, "Preview", []any{p, err}, []any{plugins.Preview{Text: "preview of clip1", Left: "left", Right: "right"}, nil})
	if _, err := f.Preview("clipboard", "missing"); err == nil {
		t.Error("Preview of a missing item returned no error")
	}
	eq(t, "Remove", f.Remove("clipboard", "clip2"), error(nil))
	eq(t, "removed", f.clip.removed, []string{"clip2"})

	for _, id := range []string{"apps", "nope", ""} {
		if _, err := f.Preview(id, "x"); err == nil {
			t.Errorf("Preview(%q) returned no error", id)
		}
		if err := f.Remove(id, "x"); err == nil {
			t.Errorf("Remove(%q) returned no error", id)
		}
	}
}

func TestPluginPanicsAreContained(t *testing.T) {
	f := newFixture(t)
	f.calc.search = func(string) []plugins.Item { panic("calc is broken") }
	eq(t, "search with a broken plugin", rowIDs(f.Search("launcher", "x")), []string{"apps/app1", "apps/app2", "apps/app3"})

	broken := &brokenPlugin{}
	b, err := New([]plugins.Plugin{broken})
	if err != nil {
		t.Fatal(err)
	}
	if err := b.Run("broken", "x", ""); err == nil || !strings.Contains(err.Error(), "broken") {
		t.Errorf("Run = %v", err)
	}
	if _, err := b.Preview("broken", "x"); err == nil {
		t.Error("Preview returned no error")
	}
	if err := b.Remove("broken", "x"); err == nil {
		t.Error("Remove returned no error")
	}
	if _, err := b.SetOption("broken", "x", 1, false); err == nil {
		t.Error("SetOption returned no error")
	}
	eq(t, "settings with a broken plugin", b.Settings().Options, []OptionView{})
	Start(context.Background(), b, func(string) {})
}

type brokenPlugin struct{}

func (brokenPlugin) Info() plugins.Info {
	return plugins.Info{ID: "broken", Name: "壊れている", Tab: &plugins.Tab{}}
}
func (brokenPlugin) Search(string) []plugins.Item                { panic("search") }
func (brokenPlugin) Run(string, string) error                    { panic("run") }
func (brokenPlugin) Preview(string) (plugins.Preview, error)     { panic("preview") }
func (brokenPlugin) Remove(string) error                         { panic("remove") }
func (brokenPlugin) Options() []plugins.Option                   { panic("options") }
func (brokenPlugin) SetOption(string, int, bool) (string, error) { panic("set") }
func (brokenPlugin) Summary() string                             { panic("summary") }
func (brokenPlugin) Start(context.Context, func())               { panic("start") }

func TestHideAndModeChanged(t *testing.T) {
	f := newFixture(t)
	f.Hide()
	eq(t, "hidden", f.hidden, 1)
	f.HideWindow = nil
	f.Hide()

	f.ModeChanged("clipboard")
	var got []string
	f.OnMode = func(mode string) { got = append(got, mode) }
	f.ModeChanged("settings")
	f.ModeChanged("launcher")
	eq(t, "modes", got, []string{"settings", "launcher"})
}

type fakeRegistrar struct {
	mu         sync.Mutex
	registered map[string]func()
}

func (f *fakeRegistrar) Register(acc string, fn func()) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.registered[acc]; ok {
		return fmt.Errorf("%s is already registered", acc)
	}
	f.registered[acc] = fn
	return nil
}

func (f *fakeRegistrar) Unregister(acc string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.registered[acc]; !ok {
		return fmt.Errorf("%s is not registered", acc)
	}
	delete(f.registered, acc)
	return nil
}

func (f *fakeRegistrar) IsRegistered(acc string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, ok := f.registered[acc]
	return ok
}

func (f *fakeRegistrar) list() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, 0, len(f.registered))
	for acc := range f.registered {
		out = append(out, acc)
	}
	sort.Strings(out)
	return out
}

func (f *fakeRegistrar) press(acc string) {
	f.mu.Lock()
	fn := f.registered[acc]
	f.mu.Unlock()
	if fn != nil {
		fn()
	}
}

func withHotkeys(t *testing.T, f *fixture) (*fakeRegistrar, *[]string, string) {
	t.Helper()
	reg := &fakeRegistrar{registered: map[string]func(){}}
	var opened []string
	configPath := filepath.Join(t.TempDir(), "settings.json")
	keys, err := hotkeys.New(settings.Open(configPath), reg, Actions(f.Backend, "Option+Space", func(view string) { opened = append(opened, view) }))
	if err != nil {
		t.Fatal(err)
	}
	keys.Start()
	f.Hotkeys = keys
	return reg, &opened, configPath
}

func TestActions(t *testing.T) {
	f := newFixture(t)
	reg, opened, _ := withHotkeys(t, f)

	shortcuts := f.Settings().Shortcuts
	eq(t, "ids", []string{shortcuts[0].ID, shortcuts[1].ID}, []string{"launcher", "clipboard"})
	eq(t, "labels", []string{shortcuts[0].Label, shortcuts[1].Label}, []string{"ランチャーを開く", "クリップボード履歴を開く"})
	eq(t, "count", len(shortcuts), 2)
	eq(t, "registered", reg.list(), []string{"Ctrl+Option+V", "Option+Space"})

	reg.press("Ctrl+Option+V")
	reg.press("Option+Space")
	eq(t, "opened", *opened, []string{"clipboard", "launcher"})
}

func TestShortcutSettings(t *testing.T) {
	f := newFixture(t)
	reg, _, configPath := withHotkeys(t, f)

	f.SuspendShortcuts()
	eq(t, "registered while recording", reg.list(), []string{})

	if err := f.SetShortcut("clipboard", "Cmd+V"); err == nil || !strings.Contains(err.Error(), "⌘ と英数字だけ") {
		t.Errorf("SetShortcut(Cmd+V) = %v", err)
	}
	if err := f.SetShortcut("clipboard", "Option+Space"); err == nil || !strings.Contains(err.Error(), "「ランチャーを開く」と同じキーです") {
		t.Errorf("SetShortcut(duplicate) = %v", err)
	}

	if err := f.SetShortcut("clipboard", "Shift+Cmd+V"); err != nil {
		t.Fatal(err)
	}
	f.ResumeShortcuts()
	eq(t, "registered after recording", reg.list(), []string{"Option+Space", "Shift+Cmd+V"})
	shortcuts := f.Settings().Shortcuts
	eq(t, "keys", shortcuts[1].Keys, []string{"⇧", "⌘", "V"})
	eq(t, "isDefault", []bool{shortcuts[0].IsDefault, shortcuts[1].IsDefault}, []bool{true, false})
	saved := map[string]string{}
	settings.Open(configPath).Load("shortcuts", &saved)
	eq(t, "saved", saved["clipboard"], "Shift+Cmd+V")

	if err := f.ResetShortcut("clipboard"); err != nil {
		t.Fatal(err)
	}
	eq(t, "registered after reset", reg.list(), []string{"Ctrl+Option+V", "Option+Space"})
	if err := f.ResetShortcut("nope"); err == nil {
		t.Error("ResetShortcut of an unknown action returned no error")
	}

	f.SuspendShortcuts()
	f.Hide()
	eq(t, "registered after Hide", reg.list(), []string{"Ctrl+Option+V", "Option+Space"})

	f.Hotkeys = nil
	f.SuspendShortcuts()
	f.ResumeShortcuts()
	eq(t, "shortcuts without a manager", f.Settings().Shortcuts, []hotkeys.Item{})
}

func TestSettingsOptions(t *testing.T) {
	f := newFixture(t)
	home, _ := os.UserHomeDir()
	f.DataDir = filepath.Join(home, "Library", "Application Support", "MiniLauncher")

	view := f.Settings()
	option := plugins.Option{
		ID: "size", Label: "大きさ", Value: 10, Default: 10,
		Choices: []plugins.Choice{{Value: 5, Label: "小"}, {Value: 10, Label: "中"}, {Value: 20, Label: "大"}},
		Note:    "説明",
	}
	notes := option
	notes.Value = 20
	eq(t, "options", view.Options, []OptionView{{Option: option, Plugin: "clipboard"}, {Option: notes, Plugin: "notes"}})
	eq(t, "summary", view.Summary, "クリップボード履歴: 10　メモ: 20")
	if home != "" {
		eq(t, "dir", view.Dir, "~/Library/Application Support/MiniLauncher")
	}

	res, err := f.SetOption("clipboard", "size", 20, false)
	eq(t, "bigger", []any{res, err}, []any{OptionResult{Applied: true}, nil})
	eq(t, "value", f.Settings().Options[0].Value, 20)
	res, err = f.SetOption("clipboard", "size", 5, false)
	eq(t, "smaller, unconfirmed", []any{res, err}, []any{OptionResult{Warning: "5 にすると、いくつか消えます。"}, nil})
	eq(t, "value (unchanged)", f.Settings().Options[0].Value, 20)
	res, err = f.SetOption("clipboard", "size", 5, true)
	eq(t, "smaller, confirmed", []any{res, err}, []any{OptionResult{Applied: true}, nil})
	eq(t, "value", f.Settings().Options[0].Value, 5)

	for _, c := range [][2]string{{"clipboard", "nope"}, {"apps", "size"}, {"nope", "size"}, {"", ""}} {
		if res, err := f.SetOption(c[0], c[1], 1, true); err == nil || res.Applied {
			t.Errorf("SetOption(%q, %q) = %+v, %v; want an error", c[0], c[1], res, err)
		}
	}

	raw, _ := json.Marshal(f.Settings())
	var shape map[string]any
	json.Unmarshal(raw, &shape)
	for _, key := range []string{"shortcuts", "options", "summary", "dir"} {
		if _, ok := shape[key]; !ok {
			t.Errorf("settings JSON has no %q: %s", key, raw)
		}
	}
	first := shape["options"].([]any)[0].(map[string]any)
	for _, key := range []string{"plugin", "id", "label", "value", "default", "choices", "note"} {
		if _, ok := first[key]; !ok {
			t.Errorf("option JSON has no %q: %s", key, raw)
		}
	}
	raw, _ = json.Marshal(OptionResult{Warning: "w"})
	eq(t, "result JSON", string(raw), `{"applied":false,"warning":"w"}`)

	b, _ := New([]plugins.Plugin{f.apps})
	eq(t, "no options", []any{b.Settings().Options, b.Settings().Summary}, []any{[]OptionView{}, ""})
}

func TestStart(t *testing.T) {
	f := newFixture(t)
	var changed []string
	Start(context.Background(), f.Backend, func(id string) { changed = append(changed, id) })
	if f.clip.started == nil || f.notes.started == nil {
		t.Fatal("Start was not called")
	}
	f.notes.started()
	f.clip.started()
	f.clip.started()
	eq(t, "changed", changed, []string{"notes", "clipboard", "clipboard"})
}

func TestRoutes(t *testing.T) {
	f := newFixture(t)
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "next:"+r.URL.Path)
	})
	h := Routes(f.Backend)(next)
	get := func(target string) (int, string) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
		body, _ := io.ReadAll(rec.Result().Body)
		return rec.Code, string(body)
	}

	for target, want := range map[string]string{
		"/plugin/clipboard/thumb/abc":        "clipboard serves /thumb/abc?",
		"/plugin/clipboard/icon?path=%2Fa+b": "clipboard serves /icon?path=%2Fa+b",
		"/plugin/notes/":                     "notes serves /?",
		plugins.URL("notes", "image/1"):      "notes serves /image/1?",
	} {
		if code, body := get(target); code != 200 || body != want {
			t.Errorf("GET %s = %d %q, want %q", target, code, body, want)
		}
	}
	for _, target := range []string{"/", "/app.js", "/wails/runtime.js", "/plugin/apps/icon", "/plugin/nope/x", "/plugin/", "/pluginx"} {
		if code, body := get(target); code != 200 || body != "next:"+target {
			t.Errorf("GET %s = %d %q, want pass-through", target, code, body)
		}
	}
}

func TestDisplayPath(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil {
		t.Skip("no home directory")
	}
	eq(t, "inside home", displayPath(filepath.Join(home, "Library", "Application Support", "MiniLauncher")), "~/Library/Application Support/MiniLauncher")
	eq(t, "outside home", displayPath("/tmp/elsewhere"), "/tmp/elsewhere")
	eq(t, "home itself", displayPath(home), home)
	eq(t, "sibling with the same prefix", displayPath(home+"-backup/x"), home+"-backup/x")
}

func TestExportedMethodsAreTheJSAPI(t *testing.T) {
	want := []string{
		"Hide", "ModeChanged", "Preview", "Remove", "ResetShortcut", "ResumeShortcuts", "Run",
		"Search", "SetOption", "SetShortcut", "Settings", "SuspendShortcuts", "Views",
	}
	typ := reflect.TypeOf(&Backend{})
	var got []string
	for i := 0; i < typ.NumMethod(); i++ {
		got = append(got, typ.Method(i).Name)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("exported methods of *Backend = %v, want %v\nevery exported method is callable from JavaScript through Wails; keep internal logic in unexported functions or fields, or add the method here if JS should call it", got, want)
	}
}

func TestClearItems(t *testing.T) {
	f := newFixture(t)
	items := ClearItems(f.Backend)
	labels := []string{}
	for _, item := range items {
		labels = append(labels, item.Label)
	}
	eq(t, "labels", labels, []string{"クリップボード履歴をすべて消去", "メモをすべて消去"})
	items[0].Run()
	eq(t, "cleared", f.clip.cleared, 1)
	items[1].Run()
}
