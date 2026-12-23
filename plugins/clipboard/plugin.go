package clipboard

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image/png"
	"math"
	"net/http"
	"os"
	"path"
	"sort"
	"strconv"
	"sync"
	"time"
	"unicode/utf8"

	"minilauncher/internal/settings"
	"minilauncher/plugins"
)

type Config struct {
	Dir        string
	Settings   *settings.File
	Pasteboard Pasteboard
	AppName    string

	DefaultMaxEntries int
	DefaultKeepDays   int
	Hotkey            string

	PollInterval   time.Duration
	ExpireInterval time.Duration
	MaxResults     int

	Now func() time.Time
}

type Plugin struct {
	Store   *Store
	Watcher *Watcher

	cfg     Config
	changed func()

	// 保存件数と保存日数の変更は、設定の読み出しから保存までを1つの変更として行う。
	optionMu sync.Mutex
}

const id = "clipboard"

const (
	EntriesLimit = 5000
	DaysLimit    = 3650
)

var (
	maxEntriesChoices = []int{50, 100, 200, 500, 1000}
	keepDaysChoices   = []int{1, 3, 7, 14, 30, 90, 180, 365, 0}
)

// 形がずれると、メニューから「すべて消去」が黙って消える。
var _ plugins.Clearer = (*Plugin)(nil)

type retention struct {
	MaxEntries int `json:"maxEntries"`
	KeepDays   int `json:"keepDays"`
}

func validEntries(n int) bool { return n >= 1 && n <= EntriesLimit }
func validDays(n int) bool    { return n >= 0 && n <= DaysLimit }

func (r retention) valid() bool { return validEntries(r.MaxEntries) && validDays(r.KeepDays) }

func (r retention) limits() Limits {
	return Limits{MaxEntries: r.MaxEntries, MaxAge: time.Duration(r.KeepDays) * 24 * time.Hour}
}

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

func (p *Plugin) retention() retention {
	var saved struct {
		MaxEntries *int `json:"maxEntries"`
		KeepDays   *int `json:"keepDays"`
	}
	p.cfg.Settings.Load(id, &saved)
	r := retention{MaxEntries: p.cfg.DefaultMaxEntries, KeepDays: p.cfg.DefaultKeepDays}
	if n := saved.MaxEntries; n != nil && validEntries(*n) {
		r.MaxEntries = *n
	}
	if n := saved.KeepDays; n != nil && validDays(*n) {
		r.KeepDays = *n
	}
	return r
}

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

func (p *Plugin) Run(entryID, _ string) error {
	return p.Watcher.CopyToPasteboard(entryID)
}

func (p *Plugin) Preview(entryID string) (plugins.Preview, error) {
	e, ok := p.Store.Get(entryID)
	if !ok {
		return plugins.Preview{}, errNotFound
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

func (p *Plugin) Remove(entryID string) error {
	return p.Store.Delete(entryID)
}

func (p *Plugin) Clear() error {
	err := p.Store.Clear()
	p.changed()
	return err
}

// ReadText は、いまクリップボードにある文字を返す。maxBytes バイトを超えるときは、読まずに tooLarge を返す。
func (p *Plugin) ReadText(maxBytes int) (text string, tooLarge bool) {
	pb := p.cfg.Pasteboard
	n := pb.ChangeCount()
	contents := pb.Contents()
	if !contents.HasString || contents.Concealed {
		return "", false
	}
	text, tooLarge = pb.ReadString(maxBytes)
	if !mayUse(pb, n) {
		return "", false
	}
	return text, tooLarge
}

func (p *Plugin) CopyText(text string) error {
	recorded, err := p.Watcher.WriteText(text, p.cfg.AppName)
	if recorded {
		p.changed()
	}
	return err
}

func (p *Plugin) HasImage() bool {
	contents := p.cfg.Pasteboard.Contents()
	return contents.HasImage && !contents.Concealed
}

// ReadImage は、いまクリップボードにある画像を PNG で返す。履歴に残せない大きさの画像は返さない。
func (p *Plugin) ReadImage() (png []byte, ok bool) {
	pb := p.cfg.Pasteboard
	n := pb.ChangeCount()
	if !p.HasImage() {
		return nil, false
	}
	png = pb.ReadImagePNG(p.Store.opts.MaxImageBytes, maxImagePixels)
	if len(png) == 0 || !mayUse(pb, n) {
		return nil, false
	}
	return png, true
}

func (p *Plugin) CopyImage(png []byte) error {
	recorded, err := p.Watcher.WriteImage(png, p.cfg.AppName)
	if recorded {
		p.changed()
	}
	return err
}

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

func (p *Plugin) SetOption(optionID string, value int, confirmed bool) (confirmPrompt string, err error) {
	p.optionMu.Lock()
	defer p.optionMu.Unlock()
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

func (p *Plugin) Summary() string {
	entries, bytes := p.Store.Usage()
	return "クリップボード履歴 " + plugins.Thousands(entries) + " 件・" + plugins.FileSize(bytes)
}

func (p *Plugin) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	kind, entryID := path.Split(r.URL.Path)
	if (kind != "/thumb/" && kind != "/image/") || !ValidID(entryID) {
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
	// 画素数の上限がなかったころに記録した画像も、画面に展開させない。
	if cfg, err := png.DecodeConfig(bytes.NewReader(data)); err != nil || !fitsPixels(cfg) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "max-age=86400")
	_, _ = w.Write(data)
}
