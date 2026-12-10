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

const LauncherID = "launcher"

// Backend の公開メソッドは、すべて JavaScript から呼べるようになる
// （main.go で Service に埋め込んで Wails に登録しているため）。
type Backend struct {
	Hotkeys *hotkeys.Manager

	DataDir    string
	MaxResults int

	HideWindow func()
	OnMode     func(mode string)

	plugins []plugins.Plugin
	infos   []plugins.Info
}

var validID = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)

func New(list []plugins.Plugin) (*Backend, error) {
	b := &Backend{plugins: list, MaxResults: 60}
	reserved := map[string]bool{LauncherID: true, "settings": true, "shortcuts": true}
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

func (b *Backend) find(id string) (plugins.Plugin, plugins.Info, bool) {
	for i, info := range b.infos {
		if info.ID == id {
			return b.plugins[i], info, true
		}
	}
	return nil, plugins.Info{}, false
}

func guard(id string, call func()) (err error) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("プラグイン %s で問題が起きました: %v", id, r)
			err = fmt.Errorf("プラグイン %s で問題が起きました。", id)
		}
	}()
	call()
	return nil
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
		inView := info.Tab != nil && info.ID == view
		if view == LauncherID {
			inView = info.Tab == nil
		}
		if !inView {
			continue
		}
		var items []plugins.Item
		_ = guard(info.ID, func() { items = b.plugins[i].Search(query) })
		for _, item := range items {
			row := Row{Item: item, Plugin: info.ID, Action: info.Action}
			if item.Weak {
				weak = append(weak, row)
			} else {
				strong = append(strong, row)
			}
		}
	}
	rows := append(strong, weak...)
	if len(rows) > b.MaxResults {
		rows = rows[:b.MaxResults]
	}
	return rows
}

func (b *Backend) Run(pluginID, itemID string) error {
	p, _, ok := b.find(pluginID)
	if !ok {
		return errNoPlugin
	}
	var err error
	if failure := guard(pluginID, func() { err = p.Run(itemID) }); failure != nil {
		return failure
	}
	return err
}

func (b *Backend) Preview(pluginID, itemID string) (plugins.Preview, error) {
	p, _, _ := b.find(pluginID)
	previewer, ok := p.(plugins.Previewer)
	if !ok {
		return plugins.Preview{}, errNoPlugin
	}
	var preview plugins.Preview
	var err error
	if failure := guard(pluginID, func() { preview, err = previewer.Preview(itemID) }); failure != nil {
		return plugins.Preview{}, failure
	}
	return preview, err
}

func (b *Backend) Remove(pluginID, itemID string) error {
	p, _, _ := b.find(pluginID)
	remover, ok := p.(plugins.Remover)
	if !ok {
		return errNoPlugin
	}
	var err error
	if failure := guard(pluginID, func() { err = remover.Remove(itemID) }); failure != nil {
		return failure
	}
	return err
}

func (b *Backend) Hide() {
	if b.HideWindow != nil {
		b.HideWindow()
	}
	b.ResumeShortcuts()
}

func (b *Backend) ModeChanged(mode string) {
	if b.OnMode != nil {
		b.OnMode(mode)
	}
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
	view := SettingsView{Shortcuts: []hotkeys.Item{}, Options: []OptionView{}, Dir: displayPath(b.DataDir)}
	if b.Hotkeys != nil {
		view.Shortcuts = b.Hotkeys.List()
	}
	var summaries []string
	for i, info := range b.infos {
		if c, ok := b.plugins[i].(plugins.Configurable); ok {
			var options []plugins.Option
			_ = guard(info.ID, func() { options = c.Options() })
			for _, option := range options {
				view.Options = append(view.Options, OptionView{Option: option, Plugin: info.ID})
			}
		}
		if s, ok := b.plugins[i].(plugins.Summarizer); ok {
			var summary string
			_ = guard(info.ID, func() { summary = s.Summary() })
			if summary != "" {
				summaries = append(summaries, summary)
			}
		}
	}
	view.Summary = strings.Join(summaries, "　")
	return view
}

func (b *Backend) SetOption(pluginID, optionID string, value int, confirmed bool) (OptionResult, error) {
	p, _, _ := b.find(pluginID)
	configurable, ok := p.(plugins.Configurable)
	if !ok {
		return OptionResult{}, errNoPlugin
	}
	var warning string
	var err error
	if failure := guard(pluginID, func() { warning, err = configurable.SetOption(optionID, value, confirmed) }); failure != nil {
		return OptionResult{}, failure
	}
	if err != nil {
		return OptionResult{}, err
	}
	return OptionResult{Applied: warning == "", Warning: warning}, nil
}

func (b *Backend) SetShortcut(id, accelerator string) error {
	return b.Hotkeys.Set(id, accelerator)
}

func (b *Backend) ResetShortcut(id string) error {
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
	return actions
}

func Start(ctx context.Context, b *Backend, changed func(pluginID string)) {
	for i, info := range b.infos {
		if s, ok := b.plugins[i].(plugins.Starter); ok {
			_ = guard(info.ID, func() { s.Start(ctx, func() { changed(info.ID) }) })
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
