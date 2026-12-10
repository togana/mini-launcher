package hotkeys

import (
	"fmt"
	"strings"
	"sync"

	"minilauncher/internal/settings"
)

// Registrar は OS へのグローバルショートカットの登録口。
// Wails の app.GlobalShortcut がそのままこれを満たす。
type Registrar interface {
	Register(accelerator string, callback func()) error
	Unregister(accelerator string) error
	IsRegistered(accelerator string) bool
}

// Action はショートカットを割り当てられる操作。
type Action struct {
	ID      string // 設定ファイルのキーにもなる（例: "launcher"）
	Label   string // 設定画面に出す名前
	Default string // 既定のショートカット
	Run     func() // 押されたときに呼ぶ
}

// Item は設定画面に渡す1行ぶんの情報。
type Item struct {
	ID          string   `json:"id"`
	Label       string   `json:"label"`
	Accelerator string   `json:"accelerator"` // 例: "Ctrl+Option+V"
	Keys        []string `json:"keys"`        // 例: ["⌃", "⌥", "V"]
	IsDefault   bool     `json:"isDefault"`
}

// Manager はショートカットの設定を持ち、変更を OS と設定ファイルに反映する。
//
// メインスレッドからは呼ばないこと。登録・解除は Wails がメインスレッドに
// 処理を回して完了を待つので、メインスレッドがこの Manager のロックを待つと固まる。
type Manager struct {
	file    *settings.File
	reg     Registrar
	actions []Action

	// OnChange は設定が変わったあとに呼ばれる（メニューの表示を更新するなど）。
	OnChange func()
	// Logf は登録に失敗したときなどの記録先（任意）。
	Logf func(format string, args ...any)

	mu      sync.Mutex
	current map[string]Shortcut // いまの設定（操作の ID → ショートカット）
}

// New は設定ファイルの内容から Manager を作る。ファイルに値がない・使えない値が
// 入っている場合は既定値を使う。OS への登録は Start を呼ぶまで行わない。
func New(file *settings.File, reg Registrar, actions []Action) (*Manager, error) {
	m := &Manager{file: file, reg: reg, actions: actions}

	defaults := map[string]Shortcut{}
	for _, a := range actions {
		sc, err := parseValid(a.Default)
		if err != nil {
			return nil, fmt.Errorf("既定のショートカット %q（%s）が正しくありません: %w", a.Default, a.ID, err)
		}
		defaults[a.ID] = sc
	}
	if id, other := duplicate(actions, defaults); id != "" {
		return nil, fmt.Errorf("既定のショートカットが重なっています（%s と %s）", id, other)
	}

	// 保存されている値を重ねる。使えない値は、その項目だけ既定値のままにする。
	saved := map[string]string{}
	file.Load(section, &saved)
	loaded := map[string]Shortcut{}
	for _, a := range actions {
		loaded[a.ID] = defaults[a.ID]
		if s, ok := saved[a.ID]; ok {
			if sc, err := parseValid(s); err == nil {
				loaded[a.ID] = sc
			}
		}
	}
	// 重なりがある場合は、どちらを生かすか決められないので全部を既定値に戻す。
	if id, _ := duplicate(actions, loaded); id != "" {
		loaded = defaults
	}
	m.current = loaded
	return m, nil
}

// duplicate は同じショートカットを持つ2つの操作の ID を返す。なければ空文字。
func duplicate(actions []Action, shortcuts map[string]Shortcut) (string, string) {
	seen := map[Shortcut]string{}
	for _, a := range actions {
		sc := shortcuts[a.ID]
		if other, ok := seen[sc]; ok {
			return a.ID, other
		}
		seen[sc] = a.ID
	}
	return "", ""
}

func (m *Manager) action(id string) (Action, bool) {
	for _, a := range m.actions {
		if a.ID == id {
			return a, true
		}
	}
	return Action{}, false
}

func (m *Manager) logf(format string, args ...any) {
	if m.Logf != nil {
		m.Logf(format, args...)
	}
}

// Start は現在の設定を OS に登録する。起動時に1回呼ぶ。
func (m *Manager) Start() { m.Resume() }

// Suspend はすべてのショートカットを一時的に OS から外す。
// 設定画面でキーを記録している間、押したキーがショートカットとして
// 横取りされないようにするために使う。Resume で元に戻す。
func (m *Manager) Suspend() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, a := range m.actions {
		acc := m.current[a.ID].String()
		if !m.reg.IsRegistered(acc) {
			continue
		}
		if err := m.reg.Unregister(acc); err != nil {
			m.logf("ショートカット %s の登録を解除できませんでした: %v", acc, err)
		}
	}
}

// Resume は、設定されているショートカットのうち OS に登録されていないものを登録する。
// 何度呼んでもよい。ウィンドウを出すとき・隠すときにも念のため呼んでいて、
// 「ショートカットが外れたままで呼び出せない」状態が残らないようにしている。
func (m *Manager) Resume() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, a := range m.actions {
		acc := m.current[a.ID].String()
		if m.reg.IsRegistered(acc) {
			continue
		}
		if err := m.reg.Register(acc, a.Run); err != nil {
			m.logf("ショートカット %s（%s）を登録できませんでした: %v", acc, a.Label, err)
		}
	}
}

// List は設定画面に出す一覧を返す。
func (m *Manager) List() []Item {
	m.mu.Lock()
	defer m.mu.Unlock()
	items := make([]Item, len(m.actions))
	for i, a := range m.actions {
		sc := m.current[a.ID]
		def, _ := Parse(a.Default)
		items[i] = Item{
			ID: a.ID, Label: a.Label, Accelerator: sc.String(), Keys: sc.Keys(),
			IsDefault: sc == def,
		}
	}
	return items
}

// Display は操作 id のショートカットを "⌃⌥V" のような1つの文字列で返す。
func (m *Manager) Display(id string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return strings.Join(m.current[id].Keys(), "")
}

// Set は操作 id のショートカットを accelerator に変える。
// 使えない組み合わせ、ほかの操作との重なり、OS に断られた場合はエラーを返し、
// 設定は元のまま残る。成功したらその場で有効になり、設定ファイルにも保存する。
func (m *Manager) Set(id, accelerator string) error {
	act, ok := m.action(id)
	if !ok {
		return fmt.Errorf("操作 %q はありません。", id)
	}
	next, err := parseValid(accelerator)
	if err != nil {
		return err
	}

	m.mu.Lock()
	for _, other := range m.actions {
		if other.ID != id && m.current[other.ID] == next {
			m.mu.Unlock()
			return fmt.Errorf("「%s」と同じキーです。", other.Label)
		}
	}
	old := m.current[id]
	// 先に新しいキーを登録する。断られた場合、古いキーは登録されたまま残る。
	if acc := next.String(); !m.reg.IsRegistered(acc) {
		if err := m.reg.Register(acc, act.Run); err != nil {
			m.mu.Unlock()
			return fmt.Errorf("このキーは登録できませんでした（%v）。", err)
		}
	}
	if acc := old.String(); old != next && m.reg.IsRegistered(acc) {
		if err := m.reg.Unregister(acc); err != nil {
			m.logf("ショートカット %s の登録を解除できませんでした: %v", acc, err)
		}
	}
	m.current[id] = next
	saveErr := m.saveLocked()
	m.mu.Unlock()

	if old != next && m.OnChange != nil {
		m.OnChange()
	}
	if saveErr != nil {
		return fmt.Errorf("キーは変更しましたが、設定を保存できませんでした（%v）。", saveErr)
	}
	return nil
}

// Reset は操作 id のショートカットを既定値に戻す。
func (m *Manager) Reset(id string) error {
	act, ok := m.action(id)
	if !ok {
		return fmt.Errorf("操作 %q はありません。", id)
	}
	return m.Set(id, act.Default)
}

// section は、設定ファイルの中でショートカットを入れておく場所の名前。
const section = "shortcuts"

func (m *Manager) saveLocked() error {
	// いまは組み込まれていない操作（外したプラグインなど）の分も、消さずに残す。
	shortcuts := map[string]string{}
	m.file.Load(section, &shortcuts)
	for _, a := range m.actions {
		shortcuts[a.ID] = m.current[a.ID].String()
	}
	return m.file.Save(section, shortcuts)
}
