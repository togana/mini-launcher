package apps

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os/exec"
	"strings"
	"sync"
	"time"

	"minilauncher/plugins"
)

// ランチャーとの接続。アプリの一覧づくりと検索そのものは apps.go と match.go にある。

// Config は New に渡す設定。macOS に頼る処理は関数で受け取る（テストでは差し替える）。
type Config struct {
	Roots     []string // アプリを探すフォルダ（nil なら DefaultRoots）
	UsageFile string   // 起動回数の保存先（よく使うアプリを上に出すため）

	DisplayName func(appPath string) string         // 画面に出す名前（日本語名など）を返す
	IconPNG     func(appPath string, px int) []byte // アイコンを PNG で返す
	Open        func(appPath string) error          // アプリを起動する（nil なら open コマンド）

	MaxResults int // 一度に返す件数
	IconPixels int // アイコンの解像度
}

// Plugin は plugins.Plugin を実装する。
type Plugin struct {
	Index *Index
	cfg   Config

	iconMu  sync.Mutex // icons を守る
	icons   map[string][]byte
	iconGen sync.Mutex // アイコンの生成（AppKit での描画）を1つずつにする
}

// New はアプリ検索のプラグインを作る。
func New(cfg Config) *Plugin {
	if cfg.Roots == nil {
		cfg.Roots = DefaultRoots()
	}
	if cfg.Open == nil {
		cfg.Open = openWithSystem
	}
	return &Plugin{Index: NewIndex(cfg.Roots, cfg.UsageFile, cfg.DisplayName), cfg: cfg, icons: map[string][]byte{}}
}

const id = "apps"

func (p *Plugin) Info() plugins.Info {
	return plugins.Info{
		ID:      id,
		Name:    "アプリ",
		Glyph:   "M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z",
		Action:  "開く",
		Accepts: "アプリ名",
	}
}

// Start は起動時に、裏でアプリの一覧を作る。
func (p *Plugin) Start(_ context.Context, changed func()) {
	go func() {
		p.Index.Rescan()
		changed() // それより先に画面を開いていた場合に、一覧を出す
	}()
}

// Search は query に合うアプリを返す。空ならよく使う順の一覧。
func (p *Plugin) Search(query string) []plugins.Item {
	if query == "" {
		// 開いた直後の検索。新しく入れたアプリを拾うため、一覧が古ければ裏で作り直しておく。
		go p.Index.RescanIfStale(time.Minute)
	}
	found, strong := p.Index.SearchRanked(query, p.cfg.MaxResults)
	items := make([]plugins.Item, len(found))
	for i, a := range found {
		items[i] = plugins.Item{
			ID:    a.Path,
			Title: a.Name,
			Icon:  plugins.URL(id, "icon?path="+url.QueryEscape(a.Path)),
			Weak:  i >= strong, // 名前の途中や飛び飛びの一致は、ほかの機能の候補より後ろでよい
		}
		if !strings.EqualFold(a.Name, a.File) {
			items[i].Subtitle = a.File // 表示名とファイル名が違うとき（例: メモ / Notes）
		}
	}
	return items
}

// Run はアプリを起動する。id はアプリのパス。
func (p *Plugin) Run(appPath string) error {
	// 一覧にあるものだけを起動する（画面から任意のパスを開かせない）。
	if !p.Index.Contains(appPath) {
		return errors.New("一覧にないアプリです")
	}
	if err := p.cfg.Open(appPath); err != nil {
		return err
	}
	p.Index.RecordLaunch(appPath)
	return nil
}

func openWithSystem(appPath string) error {
	out, err := exec.Command("/usr/bin/open", appPath).CombinedOutput()
	if err != nil {
		return fmt.Errorf("起動できませんでした: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

// ServeHTTP はアプリのアイコンを返す（/plugin/apps/icon?path=<アプリのパス>）。
func (p *Plugin) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	appPath := r.URL.Query().Get("path")
	if r.URL.Path != "/icon" || p.cfg.IconPNG == nil || !p.Index.Contains(appPath) {
		http.NotFound(w, r)
		return
	}
	data := p.icon(appPath)
	if len(data) == 0 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "max-age=3600")
	_, _ = w.Write(data)
}

// icon はアプリのアイコンを返す。一度作ったものは覚えておく。
func (p *Plugin) icon(appPath string) []byte {
	p.iconGen.Lock()
	defer p.iconGen.Unlock()

	p.iconMu.Lock()
	data, cached := p.icons[appPath]
	p.iconMu.Unlock()
	if cached {
		return data
	}
	data = p.cfg.IconPNG(appPath, p.cfg.IconPixels)
	p.iconMu.Lock()
	p.icons[appPath] = data
	p.iconMu.Unlock()
	return data
}
