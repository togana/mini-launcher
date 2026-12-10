package hotkeys

import (
	"fmt"
	"strings"
	"sync"

	"minilauncher/internal/settings"
)

type Registrar interface {
	Register(accelerator string, callback func()) error
	Unregister(accelerator string) error
	IsRegistered(accelerator string) bool
}

type Action struct {
	ID      string
	Label   string
	Default string
	Run     func()
	// Glyph は、設定画面の行に出すアイコン。ビューを開く操作は、画面がビューのものを出すので空でよい。
	Glyph string
}

type Item struct {
	ID          string   `json:"id"`
	Label       string   `json:"label"`
	Accelerator string   `json:"accelerator"`
	Keys        []string `json:"keys"`
	IsDefault   bool     `json:"isDefault"`
	Glyph       string   `json:"glyph,omitempty"`
}

// メインスレッドからは呼ばないこと。登録・解除は Wails がメインスレッドに
// 処理を回して完了を待つので、メインスレッドがこの Manager のロックを待つと固まる。
type Manager struct {
	file    *settings.File
	reg     Registrar
	actions []Action

	OnChange func()
	Logf     func(format string, args ...any)

	mu      sync.Mutex
	current map[string]Shortcut
}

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

	saved := map[string]string{}
	file.Load(Section, &saved)
	loaded := map[string]Shortcut{}
	for _, a := range actions {
		loaded[a.ID] = defaults[a.ID]
		if s, ok := saved[a.ID]; ok {
			if sc, err := parseValid(s); err == nil {
				loaded[a.ID] = sc
			}
		}
	}
	if id, _ := duplicate(actions, loaded); id != "" {
		loaded = defaults
	}
	m.current = loaded
	return m, nil
}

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

func (m *Manager) Start() { m.Resume() }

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

func (m *Manager) List() []Item {
	m.mu.Lock()
	defer m.mu.Unlock()
	items := make([]Item, len(m.actions))
	for i, a := range m.actions {
		sc := m.current[a.ID]
		def, _ := Parse(a.Default)
		items[i] = Item{
			ID: a.ID, Label: a.Label, Accelerator: sc.String(), Keys: sc.Keys(),
			IsDefault: sc == def, Glyph: a.Glyph,
		}
	}
	return items
}

func (m *Manager) Display(id string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return strings.Join(m.current[id].Keys(), "")
}

func (m *Manager) Set(id, accelerator string) error {
	act, ok := m.action(id)
	if !ok {
		return fmt.Errorf("操作 %q はありません。", id)
	}
	next, err := parseValid(accelerator)
	if err != nil {
		return err
	}

	changed, err := m.rebind(act, next)
	if changed && m.OnChange != nil {
		m.OnChange()
	}
	return err
}

func (m *Manager) rebind(act Action, next Shortcut) (changed bool, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, other := range m.actions {
		if other.ID != act.ID && m.current[other.ID] == next {
			return false, fmt.Errorf("「%s」と同じキーです。", other.Label)
		}
	}
	old := m.current[act.ID]
	if acc := next.String(); !m.reg.IsRegistered(acc) {
		if err := m.reg.Register(acc, act.Run); err != nil {
			return false, fmt.Errorf("このキーは登録できませんでした（%v）。", err)
		}
	}
	if acc := old.String(); old != next && m.reg.IsRegistered(acc) {
		if err := m.reg.Unregister(acc); err != nil {
			m.logf("ショートカット %s の登録を解除できませんでした: %v", acc, err)
		}
	}
	m.current[act.ID] = next
	if err := m.saveLocked(); err != nil {
		return old != next, fmt.Errorf("キーは変更しましたが、設定を保存できませんでした（%v）。", err)
	}
	return old != next, nil
}

func (m *Manager) Reset(id string) error {
	act, ok := m.action(id)
	if !ok {
		return fmt.Errorf("操作 %q はありません。", id)
	}
	return m.Set(id, act.Default)
}

const Section = "shortcuts"

func (m *Manager) saveLocked() error {
	shortcuts := map[string]string{}
	m.file.Load(Section, &shortcuts)
	for _, a := range m.actions {
		shortcuts[a.ID] = m.current[a.ID].String()
	}
	return m.file.Save(Section, shortcuts)
}
