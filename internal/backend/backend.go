package backend

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"minilauncher/internal/hotkeys"
	"minilauncher/plugins"
)

const (
	LauncherID = "launcher"
	SettingsID = "settings"
)

// Backend の公開メソッドは、すべて JavaScript から呼べるようになる
// （main.go で Service に埋め込んで Wails に登録しているため）。
type Backend struct {
	// Hotkeys は、作るのに Actions(b) が要るので、New のあとで1回だけ入れる。
	Hotkeys *hotkeys.Manager

	dataDir    string
	maxResults int

	plugins []plugins.Plugin
	infos   []plugins.Info
}

type Config struct {
	DataDir string
	// MaxResults は、1回の検索で返す行の上限。0 なら上限なし。
	MaxResults int
}

var validID = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)

func New(list []plugins.Plugin, cfg Config) (*Backend, error) {
	b := &Backend{plugins: list, dataDir: cfg.DataDir, maxResults: cfg.MaxResults}
	reserved := map[string]bool{LauncherID: true, SettingsID: true, hotkeys.Section: true}
	seen := map[string]bool{}
	for _, p := range list {
		info := p.Info()
		switch {
		case !validID.MatchString(info.ID):
			return nil, fmt.Errorf("プラグインの ID %q が正しくありません（英小文字で始め、英小文字・数字・- だけを使う）", info.ID)
		case reserved[info.ID]:
			return nil, fmt.Errorf("プラグインの ID %q は本体が使っているので使えません", info.ID)
		case seen[info.ID]:
			return nil, fmt.Errorf("プラグインの ID %q が重なっています", info.ID)
		case info.Name == "":
			return nil, fmt.Errorf("プラグイン %q に名前（Info.Name）がありません", info.ID)
		}
		seen[info.ID] = true
		b.infos = append(b.infos, info)
	}
	return b, nil
}

func (b *Backend) find(id string) plugins.Plugin {
	for i, info := range b.infos {
		if info.ID == id {
			return b.plugins[i]
		}
	}
	return nil
}

func viewID(info plugins.Info) string {
	if info.Tab == nil {
		return LauncherID
	}
	return info.ID
}

func guard(id string, call func() error) (err error) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("プラグイン %s で問題が起きました: %v", id, r)
			err = fmt.Errorf("プラグイン %s で問題が起きました。", id)
		}
	}()
	return call()
}

var errNoPlugin = errors.New("その機能は組み込まれていません。")

type View struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Glyph       string `json:"glyph"`
	Placeholder string `json:"placeholder"`
	Empty       string `json:"empty"`
	Preview     bool   `json:"preview"`
	Removable   bool   `json:"removable"`
}

const glyphLauncher = "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21"

func (b *Backend) Views() []View {
	launcher := View{ID: LauncherID, Name: "ランチャー", Glyph: glyphLauncher, Placeholder: "検索"}
	var accepts []string
	var tabs []View
	for i, info := range b.infos {
		if info.Tab == nil {
			if info.Accepts != "" {
				accepts = append(accepts, info.Accepts)
			}
			continue
		}
		_, previews := b.plugins[i].(plugins.Previewer)
		_, removes := b.plugins[i].(plugins.Remover)
		tabs = append(tabs, View{
			ID: info.ID, Name: info.Name, Glyph: info.Glyph,
			Placeholder: info.Tab.Placeholder, Empty: info.Tab.Empty,
			Preview: previews, Removable: removes,
		})
	}
	if len(accepts) > 0 {
		launcher.Placeholder = strings.Join(accepts, "、") + "を入力"
	}
	return append([]View{launcher}, tabs...)
}

type Row struct {
	plugins.Item
	Plugin string `json:"plugin"`
	Action string `json:"action"`
}

func (b *Backend) Search(view, query string) []Row {
	strong := []Row{}
	var weak []Row
	for i, info := range b.infos {
		if viewID(info) != view {
			continue
		}
		var items []plugins.Item
		_ = guard(info.ID, func() error { items = b.plugins[i].Search(query); return nil })
		for _, item := range items {
			row := Row{Item: item, Plugin: info.ID, Action: info.Action}
			if item.Action != "" {
				row.Action = item.Action
			}
			if item.Weak {
				weak = append(weak, row)
			} else {
				strong = append(strong, row)
			}
		}
	}
	rows := append(strong, weak...)
	if b.maxResults > 0 && len(rows) > b.maxResults {
		rows = rows[:b.maxResults]
	}
	return rows
}

func (b *Backend) Run(pluginID, itemID, data string) error {
	p := b.find(pluginID)
	if p == nil {
		return errNoPlugin
	}
	return guard(pluginID, func() error { return p.Run(itemID, data) })
}

func (b *Backend) Preview(pluginID, itemID string) (plugins.Preview, error) {
	previewer, ok := b.find(pluginID).(plugins.Previewer)
	if !ok {
		return plugins.Preview{}, errNoPlugin
	}
	var preview plugins.Preview
	err := guard(pluginID, func() (err error) {
		preview, err = previewer.Preview(itemID)
		return err
	})
	return preview, err
}

func (b *Backend) Remove(pluginID, itemID string) error {
	remover, ok := b.find(pluginID).(plugins.Remover)
	if !ok {
		return errNoPlugin
	}
	return guard(pluginID, func() error { return remover.Remove(itemID) })
}

type SettingsView struct {
	Shortcuts []hotkeys.Item `json:"shortcuts"`
	Options   []OptionView   `json:"options"`
	Summary   string         `json:"summary"`
	Dir       string         `json:"dir"`
}

type OptionView struct {
	plugins.Option
	Plugin string `json:"plugin"`
}

type OptionResult struct {
	Applied bool   `json:"applied"`
	Warning string `json:"warning"`
}

func (b *Backend) Settings() SettingsView {
	view := SettingsView{Shortcuts: []hotkeys.Item{}, Options: []OptionView{}, Dir: displayPath(b.dataDir)}
	if b.Hotkeys != nil {
		view.Shortcuts = b.Hotkeys.List()
	}
	var summaries []string
	for i, info := range b.infos {
		if c, ok := b.plugins[i].(plugins.Configurable); ok {
			var options []plugins.Option
			_ = guard(info.ID, func() error { options = c.Options(); return nil })
			for _, option := range options {
				view.Options = append(view.Options, OptionView{Option: option, Plugin: info.ID})
			}
		}
		if s, ok := b.plugins[i].(plugins.Summarizer); ok {
			var summary string
			_ = guard(info.ID, func() error { summary = s.Summary(); return nil })
			if summary != "" {
				summaries = append(summaries, summary)
			}
		}
	}
	view.Summary = strings.Join(summaries, "　")
	return view
}

func (b *Backend) SetOption(pluginID, optionID string, value int, confirmed bool) (OptionResult, error) {
	configurable, ok := b.find(pluginID).(plugins.Configurable)
	if !ok {
		return OptionResult{}, errNoPlugin
	}
	var warning string
	err := guard(pluginID, func() (err error) {
		warning, err = configurable.SetOption(optionID, value, confirmed)
		return err
	})
	if err != nil {
		return OptionResult{}, err
	}
	return OptionResult{Applied: warning == "", Warning: warning}, nil
}

var errNoHotkeys = errors.New("ショートカットは使えません。")

func (b *Backend) SetShortcut(id, accelerator string) error {
	if b.Hotkeys == nil {
		return errNoHotkeys
	}
	return b.Hotkeys.Set(id, accelerator)
}

func (b *Backend) ResetShortcut(id string) error {
	if b.Hotkeys == nil {
		return errNoHotkeys
	}
	return b.Hotkeys.Reset(id)
}

func (b *Backend) SuspendShortcuts() {
	if b.Hotkeys != nil {
		b.Hotkeys.Suspend()
	}
}

func (b *Backend) ResumeShortcuts() {
	if b.Hotkeys != nil {
		b.Hotkeys.Resume()
	}
}

func displayPath(p string) string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return p
	}
	if rel, err := filepath.Rel(home, p); err == nil && rel != "." && !strings.HasPrefix(rel, "..") {
		return "~/" + filepath.ToSlash(rel)
	}
	return p
}

func Actions(b *Backend, launcherHotkey string, open func(view string)) []hotkeys.Action {
	actions := []hotkeys.Action{{
		ID: LauncherID, Label: "ランチャーを開く", Default: launcherHotkey,
		Run: func() { open(LauncherID) },
	}}
	for _, info := range b.infos {
		if info.Tab == nil || info.Tab.Hotkey == "" {
			continue
		}
		actions = append(actions, hotkeys.Action{
			ID: info.ID, Label: info.Name + "を開く", Default: info.Tab.Hotkey,
			Run: func() { open(info.ID) },
		})
	}
	for _, trigger := range Triggers(b) {
		actions = append(actions, hotkeys.Action{
			ID: trigger.ID, Label: trigger.Label, Default: trigger.Hotkey, Run: trigger.Run, Glyph: trigger.Glyph,
		})
	}
	return actions
}

// TriggerItem は、プラグインがショートカットで動かせるようにしている操作。ID はプラグインの ID。
type TriggerItem struct {
	ID     string
	Label  string
	Glyph  string
	Hotkey string
	Run    func()
}

func Triggers(b *Backend) []TriggerItem {
	var items []TriggerItem
	for i, info := range b.infos {
		t, ok := b.plugins[i].(plugins.Triggerer)
		if !ok {
			continue
		}
		var trigger plugins.Trigger
		_ = guard(info.ID, func() error { trigger = t.Trigger(); return nil })
		if trigger.Run == nil || trigger.Hotkey == "" {
			continue
		}
		items = append(items, TriggerItem{
			ID: info.ID, Label: trigger.Label, Glyph: info.Glyph, Hotkey: trigger.Hotkey,
			Run: func() { _ = guard(info.ID, func() error { trigger.Run(); return nil }) },
		})
	}
	return items
}

type MenuItem struct {
	Label string
	Run   func()
}

func ClearItems(b *Backend) []MenuItem {
	var items []MenuItem
	for i, info := range b.infos {
		if c, ok := b.plugins[i].(plugins.Clearer); ok {
			items = append(items, MenuItem{
				Label: info.Name + "をすべて消去",
				Run: func() {
					if err := guard(info.ID, c.Clear); err != nil {
						log.Printf("%sを消去できませんでした: %v", info.Name, err)
					}
				},
			})
		}
	}
	return items
}

// Start は、裏で動くプラグインを始める。候補が変わると、そのプラグインの行が出るビューの ID で changed を呼ぶ。
func Start(ctx context.Context, b *Backend, changed func(view string)) {
	for i, info := range b.infos {
		if s, ok := b.plugins[i].(plugins.Starter); ok {
			view := viewID(info)
			_ = guard(info.ID, func() error { s.Start(ctx, func() { changed(view) }); return nil })
		}
	}
}

func Routes(b *Backend) func(next http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		mux := http.NewServeMux()
		for i, info := range b.infos {
			if h, ok := b.plugins[i].(http.Handler); ok {
				prefix := "/plugin/" + info.ID
				mux.Handle(prefix+"/", http.StripPrefix(prefix, h))
			}
		}
		mux.Handle("/", next)
		return mux
	}
}
