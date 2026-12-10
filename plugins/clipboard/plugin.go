package clipboard

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"path"
	"sort"
	"strconv"
	"time"
	"unicode/utf8"

	"minilauncher/internal/settings"
	"minilauncher/plugins"
)

// ランチャーとの接続。履歴の保存は store.go、クリップボードの監視は watcher.go にある。

// Config は New に渡す設定。
type Config struct {
	Dir        string         // 履歴の保存先のフォルダ
	Settings   *settings.File // 設定ファイル（残す件数と期間を保存する）
	Pasteboard Pasteboard     // macOS のクリップボードへの出入り口
	AppName    string         // このアプリの名前（CopyText で入れた文字の「コピー元」として履歴に残す）

	DefaultMaxEntries int    // 残す件数の既定値
	DefaultKeepDays   int    // 残す日数の既定値（0 は無期限）
	Hotkey            string // 履歴を開く既定のショートカット

	PollInterval   time.Duration // クリップボードの変更を確かめる間隔
	ExpireInterval time.Duration // 期限を過ぎた履歴を消す間隔
	MaxResults     int           // 一度に返す件数

	Now func() time.Time // 現在時刻（テストで時計を進めるためのもの。nil なら time.Now）
}

// Plugin は plugins.Plugin と、プレビュー・削除・設定などの追加のインターフェースを実装する。
type Plugin struct {
	Store   *Store
	Watcher *Watcher

	cfg     Config
	changed func() // 履歴が変わったことを画面に知らせる（Start で受け取る）
}

const id = "clipboard"

// 設定できる範囲と、設定画面で選べる値。期間（日数）の 0 は無期限。
// 設定ファイルを手で書き換えれば、選べる値以外（範囲内）も使える。
const (
	EntriesLimit = 5000 // 件数の上限
	DaysLimit    = 3650 // 日数の上限（10年）
)

var (
	maxEntriesChoices = []int{50, 100, 200, 500, 1000}
	keepDaysChoices   = []int{1, 3, 7, 14, 30, 90, 180, 365, 0}
)

// retention は、設定ファイルに保存する内容（"clipboard" のセクション）。
type retention struct {
	MaxEntries int `json:"maxEntries"` // 残す件数
	KeepDays   int `json:"keepDays"`   // 残す日数。0 は無期限
}

func (r retention) valid() bool {
	return r.MaxEntries >= 1 && r.MaxEntries <= EntriesLimit && r.KeepDays >= 0 && r.KeepDays <= DaysLimit
}

func (r retention) limits() Limits {
	return Limits{MaxEntries: r.MaxEntries, MaxAge: time.Duration(r.KeepDays) * 24 * time.Hour}
}

// New はクリップボード履歴のプラグインを作る。保存済みの履歴を読み込み、
// 止まっている間に期限が切れたものはこの時点で消す。
func New(cfg Config) (*Plugin, error) {
	p := &Plugin{cfg: cfg, changed: func() {}}
	limits := p.retention().limits()
	store, err := Open(cfg.Dir, Options{MaxEntries: limits.MaxEntries, MaxAge: limits.MaxAge, Now: cfg.Now})
	if err != nil {
		return nil, err
	}
	p.Store = store
	p.Watcher = NewWatcher(cfg.Pasteboard, store, cfg.PollInterval)
	return p, nil
}

// retention は保存されている設定を返す。ファイルにない・範囲外の値は、その項目だけ既定値にする。
func (p *Plugin) retention() retention {
	// ファイルにない項目と 0 を区別するため、ポインタで受ける（keepDays の 0 は「無期限」）。
	var saved struct {
		MaxEntries *int `json:"maxEntries"`
		KeepDays   *int `json:"keepDays"`
	}
	p.cfg.Settings.Load(id, &saved)
	r := retention{MaxEntries: p.cfg.DefaultMaxEntries, KeepDays: p.cfg.DefaultKeepDays}
	if n := saved.MaxEntries; n != nil && (retention{MaxEntries: *n}).valid() {
		r.MaxEntries = *n
	}
	if n := saved.KeepDays; n != nil && (retention{MaxEntries: 1, KeepDays: *n}).valid() {
		r.KeepDays = *n
	}
	return r
}

// ---- plugins.Plugin ----

const (
	glyphClipboard = "M7.5 4.5h9A2.5 2.5 0 0 1 19 7v11.5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18.5V7a2.5 2.5 0 0 1 2.5-2.5ZM9 4.5v-1A1.5 1.5 0 0 1 10.5 2h3A1.5 1.5 0 0 1 15 3.5v1M9 11h6M9 15h4"
	glyphText      = "M5 7h14M5 12h14M5 17h9"
	glyphStack     = "M12 4 3.5 8.5 12 13l8.5-4.5L12 4ZM3.5 12.5 12 17l8.5-4.5M3.5 16.5 12 21l8.5-4.5"
	glyphClock     = "M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0ZM12 7.5V12l3 2"
)

func (p *Plugin) Info() plugins.Info {
	return plugins.Info{
		ID:     id,
		Name:   "クリップボード履歴",
		Glyph:  glyphClipboard,
		Action: "コピー",
		Tab: &plugins.Tab{
			Placeholder: "履歴を検索",
			Empty:       "まだ履歴がありません。\n何かコピーすると、ここに並びます。",
			Hotkey:      p.cfg.Hotkey,
		},
	}
}

// Search は query を含む履歴を新しい順に返す。
func (p *Plugin) Search(query string) []plugins.Item {
	entries := p.Store.List(query, p.cfg.MaxResults)
	items := make([]plugins.Item, len(entries))
	for i, e := range entries {
		items[i] = plugins.Item{ID: e.ID, Time: e.Time}
		if e.Kind == KindImage {
			items[i].Title = fmt.Sprintf("画像 %d × %d", e.Width, e.Height)
			items[i].Thumb = plugins.URL(id, "thumb/"+e.ID)
		} else {
			items[i].Title = plugins.OneLine(e.Text, 300)
			items[i].Glyph = glyphText
		}
	}
	return items
}

// Run は履歴1件をクリップボードに戻す。
// ウィンドウを閉じたあとも元のアプリがアクティブなままなので、続けて ⌘V を押せば貼り付けられる。
func (p *Plugin) Run(entryID string) error {
	return p.Watcher.CopyToPasteboard(entryID)
}

// ---- plugins.Previewer / plugins.Remover ----

// Preview は履歴1件の中身を返す（テキストは長すぎる場合、途中まで）。
func (p *Plugin) Preview(entryID string) (plugins.Preview, error) {
	e, ok := p.Store.Get(entryID)
	if !ok {
		return plugins.Preview{}, errors.New("履歴に見つかりません")
	}
	var preview plugins.Preview
	if e.App != "" {
		preview.Left = e.App + " からコピー"
	}
	if e.Kind == KindImage {
		preview.Image = plugins.URL(id, "image/"+e.ID)
		preview.Right = fmt.Sprintf("%d × %d、%s", e.Width, e.Height, plugins.FileSize(int64(e.Bytes)))
		return preview, nil
	}
	const limit = 20000
	preview.Text = e.Text
	if len(e.Text) > limit {
		preview.Text = plugins.CutUTF8(e.Text, limit) + "\n…（以下省略）"
	}
	preview.Right = plugins.Thousands(utf8.RuneCountInString(e.Text)) + " 文字"
	return preview, nil
}

// Remove は履歴1件を消す。
func (p *Plugin) Remove(entryID string) error {
	if !p.Store.Delete(entryID) {
		return errors.New("履歴に見つかりません")
	}
	return nil
}

// Clear は履歴をすべて消す（メニューバーの「すべて消去」から呼ばれる）。
func (p *Plugin) Clear() {
	p.Store.Clear()
	p.changed()
}

// ---- ほかのプラグインのための、クリップボードの読み書き ----
//
// 計算や変換のように「結果をコピーする」「クリップボードの中身を使う」プラグインには、
// main.go がこの2つの関数を渡す（プラグインどうしが直接知り合わなくて済むように）。

// ReadText は、いまクリップボードにある文字を返す。
// 文字がないときと、パスワードマネージャーなどが「履歴に残さないで」と印を付けた内容のときは、
// ok を false にして返す（それを加工した結果が、履歴に残ってしまうのを防ぐ）。
func (p *Plugin) ReadText() (text string, ok bool) {
	contents := p.cfg.Pasteboard.Contents()
	if !contents.HasString || contents.Concealed {
		return "", false
	}
	text = p.cfg.Pasteboard.ReadString()
	return text, text != ""
}

// CopyText は text をクリップボードに入れる。ほかのアプリでコピーしたときと同じように、
// 履歴の先頭にも（このアプリからのコピーとして）残る。
func (p *Plugin) CopyText(text string) error {
	if p.Watcher.WriteText(text, p.cfg.AppName) {
		p.changed()
	}
	return nil
}

// ---- plugins.Starter ----

// Start はクリップボードの監視と、期限を過ぎた履歴の片づけを始める。
func (p *Plugin) Start(ctx context.Context, changed func()) {
	p.changed = changed
	p.Watcher.OnChange = changed
	go p.Watcher.Run(ctx)

	if p.cfg.ExpireInterval <= 0 {
		return
	}
	go func() {
		ticker := time.NewTicker(p.cfg.ExpireInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if p.Store.Expire() > 0 {
					changed()
				}
			}
		}
	}()
}

// ---- plugins.Configurable / plugins.Summarizer ----

const (
	optionMaxEntries = "maxEntries"
	optionKeepDays   = "keepDays"
)

func entriesLabel(n int) string { return plugins.Thousands(n) + " 件" }

func daysLabel(n int) string {
	switch n {
	case 0:
		return "無期限"
	case 365:
		return "1 年"
	}
	return strconv.Itoa(n) + " 日"
}

// Options は設定画面に出す2項目（残す件数と期間）を返す。
func (p *Plugin) Options() []plugins.Option {
	r := p.retention()
	daysNote := "日数では消しません。件数を超えた分だけ、古いものから消えます。"
	if r.KeepDays > 0 {
		daysNote = "最後にコピーしてから " + daysLabel(r.KeepDays) + "を過ぎた履歴は、自動で消えます。"
	}
	return []plugins.Option{
		{
			ID: optionMaxEntries, Label: "履歴に残す件数", Glyph: glyphStack,
			Value: r.MaxEntries, Default: p.cfg.DefaultMaxEntries,
			Choices: choices(maxEntriesChoices, entriesLabel, r.MaxEntries, p.cfg.DefaultMaxEntries),
			Note:    "この件数を超えると、古いものから消えます。",
		},
		{
			ID: optionKeepDays, Label: "履歴を残す期間", Glyph: glyphClock,
			Value: r.KeepDays, Default: p.cfg.DefaultKeepDays,
			Choices: choices(keepDaysChoices, daysLabel, r.KeepDays, p.cfg.DefaultKeepDays),
			Note:    daysNote,
		},
	}
}

// choices は選べる値の一覧を作る。いまの値や既定値が presets にない場合
// （設定ファイルを手で書き換えた場合など）は、大きさの順の位置に足す。0 は「無期限」なので最後に置く。
func choices(presets []int, label func(int) string, extra ...int) []plugins.Choice {
	values := append([]int{}, presets...)
	for _, v := range extra {
		found := false
		for _, existing := range values {
			found = found || existing == v
		}
		if !found {
			values = append(values, v)
		}
	}
	rank := func(v int) int {
		if v == 0 {
			return math.MaxInt
		}
		return v
	}
	sort.SliceStable(values, func(i, j int) bool { return rank(values[i]) < rank(values[j]) })
	out := make([]plugins.Choice, len(values))
	for i, v := range values {
		out[i] = plugins.Choice{Value: v, Label: label(v)}
	}
	return out
}

// SetOption は残す件数・期間を変える。変えると消える履歴がある場合は、
// confirmed が true になるまで何も変えずに、消える件数を知らせる文を返す。
func (p *Plugin) SetOption(optionID string, value int, confirmed bool) (warning string, err error) {
	next := p.retention()
	switch optionID {
	case optionMaxEntries:
		next.MaxEntries = value
	case optionKeepDays:
		next.KeepDays = value
	default:
		return "", errors.New("その設定項目はありません。")
	}
	if !next.valid() {
		return "", errors.New("この値は設定できません。")
	}

	removes, applied := p.Store.SetLimits(next.limits(), confirmed)
	if !applied {
		if optionID == optionMaxEntries {
			return fmt.Sprintf("%sにすると、古い %s 件が消えます。", entriesLabel(value), plugins.Thousands(removes)), nil
		}
		return fmt.Sprintf("%sにすると、それより古い %s 件が消えます。", daysLabel(value), plugins.Thousands(removes)), nil
	}
	if removes > 0 {
		p.changed()
	}
	if err := p.cfg.Settings.Save(id, next); err != nil {
		return "", fmt.Errorf("変更しましたが、設定を保存できませんでした（%v）。", err)
	}
	return "", nil
}

// Summary は、いま保存している量を返す（設定画面の下端に出る）。
func (p *Plugin) Summary() string {
	entries, bytes := p.Store.Usage()
	return "クリップボード履歴 " + plugins.Thousands(entries) + " 件・" + plugins.FileSize(bytes)
}

// ---- http.Handler ----

// ServeHTTP は履歴の画像を返す。
//
//	/plugin/clipboard/thumb/<id>  一覧用の縮小版
//	/plugin/clipboard/image/<id>  原寸
func (p *Plugin) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	kind, entryID := path.Split(r.URL.Path)
	if (kind != "/thumb/" && kind != "/image/") || !ValidID(entryID) { // id をファイル名に使うので、形式を必ず確かめる
		http.NotFound(w, r)
		return
	}
	file := p.Store.ImagePath(entryID)
	if kind == "/thumb/" {
		if _, err := os.Stat(p.Store.ThumbPath(entryID)); err == nil {
			file = p.Store.ThumbPath(entryID)
		}
	}
	data, _ := os.ReadFile(file)
	if len(data) == 0 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "max-age=86400") // id ごとに内容は変わらない
	_, _ = w.Write(data)
}
