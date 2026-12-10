package hotkeys

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"

	"minilauncher/internal/settings"
)

func TestParseAndFormat(t *testing.T) {
	cases := []struct {
		in, canonical, keys string
	}{
		{"Option+Space", "Option+Space", "⌥ Space"},
		{"option+space", "Option+Space", "⌥ Space"},
		{"Ctrl+Option+V", "Ctrl+Option+V", "⌃ ⌥ V"},
		{"cmd+shift+v", "Shift+Cmd+V", "⇧ ⌘ V"}, // 修飾キーは ⌃ ⌥ ⇧ ⌘ の順にそろえる
		{"Cmd+Option+Ctrl+Shift+k", "Ctrl+Option+Shift+Cmd+K", "⌃ ⌥ ⇧ ⌘ K"},
		{"Command+Control+Alt+1", "Ctrl+Option+Cmd+1", "⌃ ⌥ ⌘ 1"},
		{" Ctrl + Option + f5 ", "Ctrl+Option+F5", "⌃ ⌥ F5"},
		{"F1", "F1", "F1"},
		{"f20", "F20", "F20"},
		{"Shift+a", "Shift+A", "⇧ A"}, // 解釈はできる（使えるかどうかは Validate が決める）
	}
	for _, c := range cases {
		sc, err := Parse(c.in)
		if err != nil {
			t.Errorf("Parse(%q): %v", c.in, err)
			continue
		}
		if got := sc.String(); got != c.canonical {
			t.Errorf("Parse(%q).String() = %q, want %q", c.in, got, c.canonical)
		}
		if got := strings.Join(sc.Keys(), " "); got != c.keys {
			t.Errorf("Parse(%q).Keys() = %q, want %q", c.in, got, c.keys)
		}
		// String の結果はもう一度 Parse しても同じ。
		if again, err := Parse(sc.String()); err != nil || again != sc {
			t.Errorf("round trip of %q failed: %+v, %v", c.in, again, err)
		}
	}

	for _, in := range []string{
		"", "+", "Cmd+", "Cmd", "Option", "Hyper+K", "Option+Tab", "Option+Return", "Option+Escape",
		"Option+Left", "Option+-", "Option+;", "Option+AB", "F0", "F21", "F01", "F1x", "Option+あ", "Option++",
	} {
		if sc, err := Parse(in); err == nil {
			t.Errorf("Parse(%q) = %+v, want an error", in, sc)
		}
	}
}

func TestValidate(t *testing.T) {
	ok := []string{
		"Option+Space", "Cmd+Space", "Ctrl+Space", "Ctrl+Option+V", "Shift+Cmd+V", "Option+V",
		"Option+1", "Ctrl+1", "Ctrl+Shift+A", "Option+Cmd+C", "F5", "Shift+F5", "Cmd+F12",
	}
	for _, s := range ok {
		if _, err := parseValid(s); err != nil {
			t.Errorf("%s should be allowed: %v", s, err)
		}
	}
	bad := map[string]string{
		"A":           "組み合わせてください", // 修飾キーなし
		"Space":       "組み合わせてください",
		"Shift+A":     "組み合わせてください", // ⇧ だけ
		"Shift+Space": "組み合わせてください",
		"Cmd+V":       "⌘ と英数字だけ", // 貼り付けを壊す
		"Cmd+C":       "⌘ と英数字だけ",
		"Cmd+1":       "⌘ と英数字だけ",
		"Ctrl+C":      "⌃ と英字だけ", // ターミナルの中断を壊す
		"Ctrl+A":      "⌃ と英字だけ",
	}
	for s, want := range bad {
		_, err := parseValid(s)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: error = %v, want one containing %q", s, err, want)
		}
	}
	if err := (Shortcut{Cmd: true}).Validate(); err == nil {
		t.Error("a shortcut without a key was accepted")
	}
}

// fakeRegistrar は OS の代わり。Wails と同じく、同じキーの二重登録と
// 未登録のキーの解除はエラーにする。
type fakeRegistrar struct {
	mu         sync.Mutex
	registered map[string]func()
	log        []string
	reject     map[string]bool // OS が断るキー
}

func newFake() *fakeRegistrar {
	return &fakeRegistrar{registered: map[string]func(){}, reject: map[string]bool{}}
}

func (f *fakeRegistrar) Register(acc string, fn func()) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.reject[acc] {
		return errors.New("OS said no")
	}
	if _, ok := f.registered[acc]; ok {
		return fmt.Errorf("%s is already registered", acc)
	}
	f.registered[acc] = fn
	f.log = append(f.log, "+"+acc)
	return nil
}

func (f *fakeRegistrar) Unregister(acc string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.registered[acc]; !ok {
		return fmt.Errorf("%s is not registered", acc)
	}
	delete(f.registered, acc)
	f.log = append(f.log, "-"+acc)
	return nil
}

func (f *fakeRegistrar) IsRegistered(acc string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, ok := f.registered[acc]
	return ok
}

// drop は「登録したはずのキーが OS 側では登録されていなかった」状況をつくる
// （Wails は起動前の登録を後回しにするので、起動時に断られるとこうなる）。
func (f *fakeRegistrar) drop(acc string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.registered, acc)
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

func (f *fakeRegistrar) takeLog() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := f.log
	f.log = nil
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

type fixture struct {
	*Manager
	reg     *fakeRegistrar
	file    string
	ran     []string
	changes int
	logs    []string
}

func newFixture(t *testing.T, file string) *fixture {
	t.Helper()
	if file == "" {
		file = filepath.Join(t.TempDir(), "settings.json")
	}
	f := &fixture{reg: newFake(), file: file}
	m, err := New(settings.Open(file), f.reg, []Action{
		{ID: "launcher", Label: "ランチャーを開く", Default: "Option+Space", Run: func() { f.ran = append(f.ran, "launcher") }},
		{ID: "clipboard", Label: "クリップボード履歴を開く", Default: "Ctrl+Option+V", Run: func() { f.ran = append(f.ran, "clipboard") }},
	})
	if err != nil {
		t.Fatal(err)
	}
	m.OnChange = func() { f.changes++ }
	m.Logf = func(format string, args ...any) { f.logs = append(f.logs, fmt.Sprintf(format, args...)) }
	f.Manager = m
	return f
}

func accelerators(items []Item) []string {
	out := make([]string, len(items))
	for i, it := range items {
		out[i] = it.ID + "=" + it.Accelerator
	}
	return out
}

func equal(t *testing.T, name string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

func TestDefaultsAndStart(t *testing.T) {
	f := newFixture(t, "")
	equal(t, "registered before Start", f.reg.list(), []string{})

	f.Start()
	equal(t, "registered", f.reg.list(), []string{"Ctrl+Option+V", "Option+Space"})

	items := f.List()
	equal(t, "list", accelerators(items), []string{"launcher=Option+Space", "clipboard=Ctrl+Option+V"})
	equal(t, "labels", []string{items[0].Label, items[1].Label}, []string{"ランチャーを開く", "クリップボード履歴を開く"})
	equal(t, "keys", items[1].Keys, []string{"⌃", "⌥", "V"})
	equal(t, "isDefault", []bool{items[0].IsDefault, items[1].IsDefault}, []bool{true, true})
	equal(t, "Display", f.Display("launcher"), "⌥Space")

	// 押すと、割り当てた操作が動く。
	f.reg.press("Ctrl+Option+V")
	f.reg.press("Option+Space")
	equal(t, "ran", f.ran, []string{"clipboard", "launcher"})

	// Start を2回呼んでも二重登録しない。
	f.reg.takeLog()
	f.Start()
	equal(t, "log after second Start", f.reg.takeLog(), []string(nil))
	if _, err := os.Stat(f.file); err == nil {
		t.Error("settings file was written although nothing changed")
	}
}

func TestSet(t *testing.T) {
	f := newFixture(t, "")
	f.Start()
	f.reg.takeLog()

	if err := f.Set("clipboard", "cmd+shift+v"); err != nil {
		t.Fatal(err)
	}
	// 新しいキーを登録してから古いキーを外す（途中で失敗しても古いほうが残るように）。
	equal(t, "registrar log", f.reg.takeLog(), []string{"+Shift+Cmd+V", "-Ctrl+Option+V"})
	equal(t, "registered", f.reg.list(), []string{"Option+Space", "Shift+Cmd+V"})
	equal(t, "OnChange calls", f.changes, 1)
	items := f.List()
	equal(t, "list", accelerators(items), []string{"launcher=Option+Space", "clipboard=Shift+Cmd+V"})
	equal(t, "isDefault", []bool{items[0].IsDefault, items[1].IsDefault}, []bool{true, false})
	equal(t, "Display", f.Display("clipboard"), "⇧⌘V")

	// 新しいキーで操作が動き、古いキーでは動かない。
	f.reg.press("Ctrl+Option+V")
	f.reg.press("Shift+Cmd+V")
	equal(t, "ran", f.ran, []string{"clipboard"})

	// ファイルに保存され、本人だけが読める。
	data, err := os.ReadFile(f.file)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"clipboard": "Shift+Cmd+V"`) || !strings.Contains(string(data), `"launcher": "Option+Space"`) {
		t.Errorf("settings file = %s", data)
	}
	if st, _ := os.Stat(f.file); st.Mode().Perm() != 0o600 {
		t.Errorf("settings file mode = %v, want 0600", st.Mode().Perm())
	}

	// 同じ値をもう一度設定しても、登録のし直しも通知もしない。
	if err := f.Set("clipboard", "Shift+Cmd+V"); err != nil {
		t.Fatal(err)
	}
	equal(t, "log after same value", f.reg.takeLog(), []string(nil))
	equal(t, "OnChange calls", f.changes, 1)

	// 既定に戻す。
	if err := f.Reset("clipboard"); err != nil {
		t.Fatal(err)
	}
	equal(t, "registered after Reset", f.reg.list(), []string{"Ctrl+Option+V", "Option+Space"})
	equal(t, "isDefault after Reset", f.List()[1].IsDefault, true)
	equal(t, "OnChange calls", f.changes, 2)
}

func TestSetRejections(t *testing.T) {
	f := newFixture(t, "")
	f.Start()
	f.reg.reject["Ctrl+Option+F9"] = true
	f.reg.takeLog()

	cases := []struct {
		id, acc, want string
	}{
		{"clipboard", "Cmd+V", "⌘ と英数字だけ"},
		{"clipboard", "Shift+A", "組み合わせてください"},
		{"clipboard", "Option+Tab", "このキーは使えません"},
		{"clipboard", "Option+Space", "「ランチャーを開く」と同じキーです"},
		{"launcher", "option+ctrl+v", "「クリップボード履歴を開く」と同じキーです"}, // 書き方が違っても同じ組み合わせ
		{"clipboard", "Ctrl+Option+F9", "登録できませんでした"},
		{"nope", "Option+K", "ありません"},
	}
	for _, c := range cases {
		err := f.Set(c.id, c.acc)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("Set(%s, %s): error = %v, want one containing %q", c.id, c.acc, err, c.want)
		}
	}
	if err := f.Reset("nope"); err == nil {
		t.Error("Reset of an unknown action returned no error")
	}
	// どれも設定・登録・ファイルを変えていない。
	equal(t, "registrar log", f.reg.takeLog(), []string(nil))
	equal(t, "registered", f.reg.list(), []string{"Ctrl+Option+V", "Option+Space"})
	equal(t, "list", accelerators(f.List()), []string{"launcher=Option+Space", "clipboard=Ctrl+Option+V"})
	equal(t, "OnChange calls", f.changes, 0)
	if _, err := os.Stat(f.file); err == nil {
		t.Error("settings file was written by a rejected change")
	}

	// 相手が先にどけば、空いたキーを使える（入れ替えは2手で行う）。
	if err := f.Set("launcher", "Option+K"); err != nil {
		t.Fatal(err)
	}
	if err := f.Set("clipboard", "Option+Space"); err != nil {
		t.Fatal(err)
	}
	equal(t, "after swap", accelerators(f.List()), []string{"launcher=Option+K", "clipboard=Option+Space"})
	// 既定に戻そうとしても、相手がその既定キーを使っている間は断る。
	if err := f.Reset("launcher"); err == nil || !strings.Contains(err.Error(), "同じキー") {
		t.Errorf("Reset onto a key in use: %v", err)
	}
}

func TestSuspendAndResume(t *testing.T) {
	f := newFixture(t, "")
	f.Start()
	f.reg.takeLog()

	// 記録中: すべて外す。何度呼んでも同じ。
	f.Suspend()
	f.Suspend()
	equal(t, "registered while suspended", f.reg.list(), []string{})
	equal(t, "unregister count", len(f.reg.takeLog()), 2)

	// 記録中に断られたキーは何も変えない。
	if err := f.Set("launcher", "Cmd+V"); err == nil {
		t.Fatal("unsafe shortcut was accepted")
	}
	equal(t, "registered after rejection", f.reg.list(), []string{})

	// 記録中に決まったキーは、その場で登録して OS に通るか確かめる。
	if err := f.Set("launcher", "Option+K"); err != nil {
		t.Fatal(err)
	}
	equal(t, "registered after Set while suspended", f.reg.list(), []string{"Option+K"})

	// 記録が終わったら残りを戻す（さっき登録したものを二重登録しない）。
	f.reg.takeLog()
	f.Resume()
	f.Resume()
	equal(t, "log on Resume", f.reg.takeLog(), []string{"+Ctrl+Option+V"})
	equal(t, "registered after Resume", f.reg.list(), []string{"Ctrl+Option+V", "Option+K"})

	// 記録をやめただけ（何も変えなかった）なら元どおり。
	f.Suspend()
	f.Resume()
	equal(t, "registered after cancel", f.reg.list(), []string{"Ctrl+Option+V", "Option+K"})
	equal(t, "logs", f.logs, []string(nil))
}

func TestPersistence(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.json")
	f := newFixture(t, file)
	f.Start()
	f.Set("launcher", "Cmd+Space")
	f.Set("clipboard", "Shift+Cmd+V")

	// 次回の起動: 保存した設定で始まり、そのキーが登録される。
	f2 := newFixture(t, file)
	equal(t, "reloaded", accelerators(f2.List()), []string{"launcher=Cmd+Space", "clipboard=Shift+Cmd+V"})
	f2.Start()
	equal(t, "registered after restart", f2.reg.list(), []string{"Cmd+Space", "Shift+Cmd+V"})

	write := func(content string) *fixture {
		t.Helper()
		if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		return newFixture(t, file)
	}
	defaults := []string{"launcher=Option+Space", "clipboard=Ctrl+Option+V"}

	// 手で書き換えた値: 書き方のゆれは受け付け、使えない値はその項目だけ既定に戻す。
	equal(t, "hand-edited", accelerators(write(`{"shortcuts":{"launcher":"alt+cmd+k","clipboard":"Cmd+V","other":"Option+Z"}}`).List()),
		[]string{"launcher=Option+Cmd+K", "clipboard=Ctrl+Option+V"})
	// 2つを入れ替えただけの設定は有効。
	equal(t, "swapped", accelerators(write(`{"shortcuts":{"launcher":"Ctrl+Option+V","clipboard":"Option+Space"}}`).List()),
		[]string{"launcher=Ctrl+Option+V", "clipboard=Option+Space"})
	// 重なっている設定は、全部を既定に戻す。
	equal(t, "duplicated", accelerators(write(`{"shortcuts":{"launcher":"Option+K","clipboard":"Option+K"}}`).List()), defaults)
	equal(t, "duplicate of a default", accelerators(write(`{"shortcuts":{"launcher":"Ctrl+Option+V"}}`).List()), defaults)
	// 壊れたファイル・空のファイル・形の違うファイルでも起動できる。
	for _, content := range []string{"{broken", "", "[]", `{"shortcuts":"x"}`, `{"shortcuts":{"launcher":5}}`, "null"} {
		equal(t, fmt.Sprintf("file %q", content), accelerators(write(content).List()), defaults)
	}
}

func TestStartWithRejectedKey(t *testing.T) {
	f := newFixture(t, "")
	f.reg.reject["Option+Space"] = true
	f.Start()

	// 片方が登録できなくても、もう片方は使える。理由は記録に残す。
	equal(t, "registered", f.reg.list(), []string{"Ctrl+Option+V"})
	if len(f.logs) != 1 || !strings.Contains(f.logs[0], "Option+Space") || !strings.Contains(f.logs[0], "ランチャーを開く") {
		t.Errorf("logs = %q", f.logs)
	}
	// 断られなくなれば、次の Resume（ウィンドウを出すとき・隠すときに呼ばれる）で登録される。
	f.Resume()
	equal(t, "still rejected", f.reg.list(), []string{"Ctrl+Option+V"})
	delete(f.reg.reject, "Option+Space")
	f.Resume()
	equal(t, "registered once accepted", f.reg.list(), []string{"Ctrl+Option+V", "Option+Space"})

	// 登録できていない操作も、別のキーには変えられる（外すものがなくても失敗しない）。
	f.reg.drop("Option+Space")
	f.reg.takeLog()
	f.logs = nil
	if err := f.Set("launcher", "Option+K"); err != nil {
		t.Fatal(err)
	}
	equal(t, "log", f.reg.takeLog(), []string{"+Option+K"})
	equal(t, "registered", f.reg.list(), []string{"Ctrl+Option+V", "Option+K"})
	equal(t, "logs", f.logs, []string(nil))
}

// 登録したはずのキーが OS 側で外れていても、Suspend / Resume / Set は破綻しない。
func TestRegistrationLostBehindOurBack(t *testing.T) {
	f := newFixture(t, "")
	f.Start()
	f.reg.drop("Option+Space")

	f.Suspend()
	equal(t, "registered while suspended", f.reg.list(), []string{})
	f.Resume()
	equal(t, "registered after Resume", f.reg.list(), []string{"Ctrl+Option+V", "Option+Space"})

	// 同じ値の再設定でも、外れていれば登録し直す（記録中に今と同じキーを押した場合など）。
	f.reg.drop("Ctrl+Option+V")
	if err := f.Set("clipboard", "Ctrl+Option+V"); err != nil {
		t.Fatal(err)
	}
	equal(t, "registered after Set", f.reg.list(), []string{"Ctrl+Option+V", "Option+Space"})
	equal(t, "OnChange calls", f.changes, 0)
	equal(t, "logs", f.logs, []string(nil))
}

// ショートカットを保存しても、設定ファイルのほかの項目（履歴の件数など）は消えない。
func TestSavingKeepsOtherSettings(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(file, []byte(`{"clipboard":{"maxEntries":500,"keepDays":30}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	f := newFixture(t, file)
	f.Start()
	if err := f.Set("launcher", "Option+K"); err != nil {
		t.Fatal(err)
	}
	reopened := settings.Open(file)
	var clipboard map[string]int
	reopened.Load("clipboard", &clipboard)
	equal(t, "clipboard settings", clipboard, map[string]int{"maxEntries": 500, "keepDays": 30})
	shortcuts := map[string]string{}
	reopened.Load("shortcuts", &shortcuts)
	equal(t, "shortcuts", shortcuts, map[string]string{"launcher": "Option+K", "clipboard": "Ctrl+Option+V"})
}

// いまは組み込まれていない操作のショートカット（外したプラグインの分など）も、保存のときに消さない。
func TestSavingKeepsUnknownShortcuts(t *testing.T) {
	file := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(file, []byte(`{"shortcuts":{"launcher":"Option+K","snippets":"Ctrl+Option+S"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	f := newFixture(t, file)
	f.Start()
	if err := f.Set("clipboard", "Shift+Cmd+V"); err != nil {
		t.Fatal(err)
	}
	shortcuts := map[string]string{}
	settings.Open(file).Load("shortcuts", &shortcuts)
	equal(t, "shortcuts", shortcuts, map[string]string{"launcher": "Option+K", "clipboard": "Shift+Cmd+V", "snippets": "Ctrl+Option+S"})
}

func TestSaveFailureKeepsTheChange(t *testing.T) {
	f := newFixture(t, filepath.Join(t.TempDir(), "missing-folder", "settings.json"))
	f.Start()
	err := f.Set("launcher", "Option+K")
	if err == nil || !strings.Contains(err.Error(), "保存できませんでした") {
		t.Fatalf("error = %v", err)
	}
	// 保存はできなくても、キー自体は変わっている（画面とメニューの表示も追従する）。
	equal(t, "registered", f.reg.list(), []string{"Ctrl+Option+V", "Option+K"})
	equal(t, "list", accelerators(f.List())[0], "launcher=Option+K")
	equal(t, "OnChange calls", f.changes, 1)
}

func TestNewRejectsBadDefaults(t *testing.T) {
	file := settings.Open(filepath.Join(t.TempDir(), "settings.json"))
	run := func() {}
	if _, err := New(file, newFake(), []Action{{ID: "a", Label: "A", Default: "Cmd+V", Run: run}}); err == nil {
		t.Error("an unsafe default was accepted")
	}
	if _, err := New(file, newFake(), []Action{
		{ID: "a", Label: "A", Default: "Option+K", Run: run},
		{ID: "b", Label: "B", Default: "option+k", Run: run},
	}); err == nil {
		t.Error("duplicate defaults were accepted")
	}
}

// 設定画面（別スレッドからの呼び出し）とホットキーが同時に動いても壊れない。
func TestConcurrentUse(t *testing.T) {
	f := newFixture(t, "")
	f.OnChange = nil
	f.Start()
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			for j := 0; j < 50; j++ {
				switch (i + j) % 5 {
				case 0:
					f.Set("launcher", fmt.Sprintf("Option+%d", j%10))
				case 1:
					f.Set("clipboard", fmt.Sprintf("Ctrl+Option+%c", 'A'+j%26))
				case 2:
					f.Suspend()
				case 3:
					f.Resume()
				default:
					f.List()
					f.Display("launcher")
				}
			}
		}(i)
	}
	wg.Wait()
	f.Resume()

	// 最後は、設定されている2つがちょうど登録されている。
	items := f.List()
	want := []string{items[0].Accelerator, items[1].Accelerator}
	sort.Strings(want)
	equal(t, "registered", f.reg.list(), want)
}
