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

type Config struct {
	Roots     []string
	UsageFile string

	DisplayName func(appPath string) string
	IconPNG     func(appPath string, px int) []byte
	Open        func(appPath string) error

	MaxResults int
	IconPixels int
}

type Plugin struct {
	Index *Index
	cfg   Config

	iconMu  sync.Mutex
	icons   map[string][]byte
	iconGen sync.Mutex
}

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

func (p *Plugin) Start(_ context.Context, changed func()) {
	go func() {
		p.Index.Rescan()
		changed()
	}()
}

func (p *Plugin) Search(query string) []plugins.Item {
	if query == "" {
		go p.Index.RescanIfStale(time.Minute)
	}
	found, strong := p.Index.SearchRanked(query, p.cfg.MaxResults)
	items := make([]plugins.Item, len(found))
	for i, a := range found {
		items[i] = plugins.Item{
			ID:    a.Path,
			Title: a.Name,
			Icon:  plugins.URL(id, "icon?path="+url.QueryEscape(a.Path)),
			Weak:  i >= strong,
		}
		if !strings.EqualFold(a.Name, a.File) {
			items[i].Subtitle = a.File
		}
	}
	return items
}

func (p *Plugin) Run(appPath string) error {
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
