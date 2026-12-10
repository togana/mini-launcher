// Package backend は、画面（frontend/ の JavaScript）から呼ばれる処理をまとめたもの。
//
// プラグイン（plugins/ 以下）を束ねて、画面には「ビュー・行・プレビュー・設定項目」という
// 共通の形で渡す。画面側は、どんなプラグインが入っているかを知らなくてよい。
//
// GUI フレームワーク（Wails）にも macOS の API にも直接は依存しない。ウィンドウを隠す
// といった環境依存の操作は関数として main から差し込んでもらうので、単体でテストできる。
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

// LauncherID は、ランチャー（専用のタブを持たないプラグインの候補をまとめて出すビュー）の ID。
const LauncherID = "launcher"

// Backend の公開メソッドは、すべて JavaScript から呼べるようになる
// （main.go で Service に埋め込んで Wails に登録しているため）。
// JS に見せたくない処理は、メソッドではなく関数やフィールドにしておくこと。
type Backend struct {
	Hotkeys *hotkeys.Manager // グローバルショートカットの設定

	DataDir    string // 設定とデータの保存先（設定画面に出す）
	MaxResults int    // 一度に返す件数

	HideWindow func()            // ウィンドウを隠す
	OnMode     func(mode string) // 画面のモードが変わったときに呼ぶ（任意）

	plugins []plugins.Plugin // main.go に並べた順
	infos   []plugins.Info   // plugins と同じ順
}

var validID = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)

// New は、list のプラグインを束ねた Backend を作る。ランチャーの候補は list の順に並ぶ。
// ID の付け方がおかしいプラグインがあればエラーを返す。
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

// guard はプラグインの処理を呼ぶ。プラグインの中で panic が起きても、アプリ全体は落とさない。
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

// ---- ビュー（ランチャーと、専用のタブ） ----

// View は画面のタブ1つ。先頭がランチャーで、そのあとに専用のタブを持つプラグインが並ぶ。
type View struct {
	ID          string `json:"id"`          // "launcher" か、プラグインの ID
	Name        string `json:"name"`        // タブに出す名前
	Glyph       string `json:"glyph"`       // 検索欄の左に出すアイコン
	Placeholder string `json:"placeholder"` // 検索欄に出す案内文
	Empty       string `json:"empty"`       // 入力が空で、候補も1つもないときに出す文
	Preview     bool   `json:"preview"`     // 右側にプレビュー欄を出すか
	Removable   bool   `json:"removable"`   // ⌃X で候補を消せるか
}

// 虫めがねの形のアイコン。
const glyphLauncher = "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21"

// Views は画面のタブの一覧を返す。画面は起動時に1回これを読んで、タブを組み立てる。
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

// Row は一覧の1行。どのプラグインの候補かを添えて画面に渡す。
type Row struct {
	plugins.Item
	Plugin string `json:"plugin"` // この候補を出したプラグインの ID（Run などに渡してもらう）
	Action string `json:"action"` // ↵ を押したときにすること（キー案内に出す）
}

// Search はビュー view の検索欄に query が入っているときの候補を返す。
// ランチャーでは、専用のタブを持たないプラグインの候補を、プラグインを並べた順につなげる。
//
// ただし、当たり方の弱い候補（Item.Weak の付いたもの）は、まとめて後ろに回す。
// 前半・後半それぞれの中では、プラグインを並べた順、プラグインが返した順のまま。
func (b *Backend) Search(view, query string) []Row {
	strong := []Row{} // 候補がなくても null ではなく空の配列を返す（JS でそのまま回せるように）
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

// Run は候補を実行する（↵）。ウィンドウを閉じるのは画面側の役目（app.js の activate を参照）。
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

// Preview は候補の中身を返す（プレビュー欄用）。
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

// Remove は候補を消す（⌃X）。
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

// Hide はウィンドウを隠す。画面側は、中身を空にして描画し終えてからこれを呼ぶ。
func (b *Backend) Hide() {
	if b.HideWindow != nil {
		b.HideWindow()
	}
	// ショートカットの記録中に閉じられた場合でも、外したままにしない。
	b.ResumeShortcuts()
}

// ModeChanged は、画面がいまどのビュー（ビューの ID か "settings"）を表示しているかを受け取る。
// Tab などで画面側だけがビューを切り替えたとき、ホットキーの
// 「同じビューを表示中なら閉じる」の判定がずれないようにするためのもの。
func (b *Backend) ModeChanged(mode string) {
	if b.OnMode != nil {
		b.OnMode(mode)
	}
}

// ---- 設定画面 ----

// SettingsView は設定画面に出す内容。
type SettingsView struct {
	Shortcuts []hotkeys.Item `json:"shortcuts"` // ショートカット（ランチャーと、専用のタブ）
	Options   []OptionView   `json:"options"`   // プラグインの設定項目
	Summary   string         `json:"summary"`   // 下端の左に出す一言（保存している量など）
	Dir       string         `json:"dir"`       // 下端の右に出す、設定とデータの保存先
}

// OptionView は設定項目1つ。どのプラグインの項目かを添えて画面に渡す。
type OptionView struct {
	plugins.Option
	Plugin string `json:"plugin"`
}

// OptionResult は SetOption の結果。
type OptionResult struct {
	Applied bool   `json:"applied"` // 設定を変えたか
	Warning string `json:"warning"` // 変えなかった場合: 確認のために画面に出す文
}

// Settings は設定画面に出す内容を返す。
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

// SetOption はプラグインの設定項目の値を変える。
//
// 変えると失われるものがあるとプラグインが判断した場合、confirmed が false なら何も変えずに、
// 確認のための文を Warning に入れて返す（Applied は false）。画面で確認を取ってから、
// confirmed を true にして呼び直してもらう。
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

// SetShortcut は操作 id（"launcher" か、タブを持つプラグインの ID）のショートカットを変える。
// 使えない組み合わせの場合は、理由をエラーで返す（画面にそのまま出す）。
func (b *Backend) SetShortcut(id, accelerator string) error {
	return b.Hotkeys.Set(id, accelerator)
}

// ResetShortcut は操作 id のショートカットを既定値に戻す。
func (b *Backend) ResetShortcut(id string) error {
	return b.Hotkeys.Reset(id)
}

// SuspendShortcuts はショートカットを一時的に無効にする。設定画面でキーを記録している間、
// 押したキー（いまのショートカットを含む）を画面で受け取れるようにするためのもの。
func (b *Backend) SuspendShortcuts() {
	if b.Hotkeys != nil {
		b.Hotkeys.Suspend()
	}
}

// ResumeShortcuts は SuspendShortcuts で無効にしたショートカットを元に戻す。
func (b *Backend) ResumeShortcuts() {
	if b.Hotkeys != nil {
		b.Hotkeys.Resume()
	}
}

// displayPath はホームフォルダ以下のパスを "~/..." の形にする。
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

// ---- main.go から使う関数（JS には見せない） ----

// Actions は、グローバルショートカットを割り当てられる操作の一覧を返す。
// ランチャーと、専用のタブを持つプラグイン（Tab.Hotkey が空でないもの）が対象。
// open は、そのビューを開く（表示中なら閉じる）関数。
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

// Start は、裏で動く処理を持つプラグイン（plugins.Starter）を始める。
// changed は、プラグインが「候補が変わった」と知らせてきたときに、その ID つきで呼ばれる。
func Start(ctx context.Context, b *Backend, changed func(pluginID string)) {
	for i, info := range b.infos {
		if s, ok := b.plugins[i].(plugins.Starter); ok {
			_ = guard(info.ID, func() { s.Start(ctx, func() { changed(info.ID) }) })
		}
	}
}

// Routes は、プラグインが配るファイル（アイコンや画像）の URL を足す HTTP ミドルウェアを返す。
// http.Handler を実装したプラグインが /plugin/<ID>/ 以下を受け持つ。
// それ以外のリクエストは next（Wails 標準の処理）に回す。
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
