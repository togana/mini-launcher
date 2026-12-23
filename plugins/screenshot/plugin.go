// Package screenshot は、画面の範囲を撮って、注釈を入れる画面に渡すプラグイン。
// 撮った画像は保存せず、注釈の画面を閉じるまでメモリに持つだけ。
package screenshot

import (
	"bytes"
	"errors"
	"image/png"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"minilauncher/plugins"
)

type Config struct {
	// Capture は、利用者に範囲を選ばせて、撮った PNG を path に書く。nil なら macOS の screencapture を使う。
	// 利用者がやめたときは、ファイルを作らない。
	Capture func(path string) error

	// HasImage と ReadImage は、クリップボードの画像に注釈を入れるときに使う。
	// 画面が展開しきれない大きさの画像は、ReadImage が返さない。
	HasImage  func() bool
	ReadImage func() (png []byte, ok bool)
	CopyImage func(png []byte) error

	// Hide は、撮る前に自分のウィンドウを隠す。撮るのをやめたときは、返した関数を呼んで元に戻す。
	Hide func() (restore func())
	// Open は、注釈の画面を出す。
	Open func(Shot)

	Hotkey string
}

// Shot は、注釈の画面に出す1枚。
type Shot struct {
	ID     string `json:"id"`
	URL    string `json:"url"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	// Scale は、画面上の 1 ポイントが何ピクセルか（Retina なら 2）。画像に書かれていなければ 0。
	Scale float64 `json:"scale"`
}

type Plugin struct {
	cfg Config

	mu      sync.Mutex
	busy    bool
	seq     int
	current Shot
	image   []byte
}

const id = "screenshot"

// 注釈を入れた画像として受け取る大きさの上限。
const maxUpload = 96 << 20

func New(cfg Config) *Plugin {
	if cfg.Capture == nil {
		cfg.Capture = Interactive
	}
	if cfg.Hide == nil {
		cfg.Hide = func() func() { return func() {} }
	}
	return &Plugin{cfg: cfg}
}

const (
	glyphCapture  = "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
	glyphAnnotate = "M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1ZM14.5 6.5l3 3"
)

const (
	itemCapture   = "capture"
	itemClipboard = "clipboard"
)

var (
	captureNames  = []string{"screenshot", "スクリーンショット", "スクショ", "capture", "キャプチャ", "撮影"}
	annotateNames = []string{"annotate", "markup", "注釈", "アノテーション"}
)

func (p *Plugin) Info() plugins.Info {
	return plugins.Info{ID: id, Name: "スクリーンショット", Glyph: glyphCapture, Action: "範囲を選んで撮る"}
}

func (p *Plugin) Search(query string) []plugins.Item {
	words := strings.Fields(plugins.Fold(query))
	capture := plugins.Match(captureNames, words)
	annotate := plugins.Match(annotateNames, words)
	if !capture && !annotate {
		return nil
	}
	var items []plugins.Item
	if capture {
		items = append(items, plugins.Item{
			ID: itemCapture, Title: "スクリーンショットを撮る", Glyph: glyphCapture,
			Subtitle: "範囲を選ぶと、矢印・囲い・テキストを入れてコピーできます",
		})
	}
	hasImage := p.cfg.HasImage != nil && p.cfg.HasImage()
	if hasImage || annotate {
		item := plugins.Item{
			ID: itemClipboard, Title: "クリップボードの画像に注釈を入れる", Glyph: glyphAnnotate,
			Action: "注釈を入れる",
		}
		if !hasImage {
			item.Subtitle = "クリップボードに画像がありません"
		}
		items = append(items, item)
	}
	return items
}

func (p *Plugin) Run(itemID, _ string) error {
	switch itemID {
	case itemCapture:
		go p.Capture()
		return nil
	case itemClipboard:
		var data []byte
		ok := false
		if p.cfg.ReadImage != nil {
			data, ok = p.cfg.ReadImage()
		}
		if !ok {
			if p.cfg.HasImage != nil && p.cfg.HasImage() {
				return errors.New("クリップボードの画像が大きすぎるか、壊れているので開けません。")
			}
			return errors.New("クリップボードに画像がありません。")
		}
		return p.open(data)
	}
	return errors.New("その操作はありません。")
}

func (p *Plugin) Trigger() plugins.Trigger {
	return plugins.Trigger{
		Label:  "スクリーンショットを撮る",
		Hotkey: p.cfg.Hotkey,
		Run:    func() { go p.Capture() },
	}
}

// Capture は、範囲を選ばせて撮り、注釈の画面を出す。選んでいる間にもう一度呼ばれても、何もしない。
func (p *Plugin) Capture() {
	p.mu.Lock()
	if p.busy {
		p.mu.Unlock()
		return
	}
	p.busy = true
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		p.busy = false
		p.mu.Unlock()
	}()

	restore := p.cfg.Hide()
	data, err := p.capture()
	if err == nil && len(data) > 0 {
		err = p.open(data)
	}
	if err != nil {
		log.Printf("スクリーンショットを撮れませんでした: %v", err)
	}
	if err != nil || len(data) == 0 {
		restore()
	}
}

func (p *Plugin) capture() ([]byte, error) {
	dir, err := os.MkdirTemp("", "minilauncher-shot-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "shot.png")
	captureErr := p.cfg.Capture(path)
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		// 利用者が esc でやめたときも、ファイルができない。
		return nil, captureErr
	}
	return data, err
}

func (p *Plugin) open(data []byte) error {
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return errors.New("画像を読めませんでした。")
	}
	p.mu.Lock()
	p.seq++
	shotID := strconv.Itoa(p.seq)
	p.current = Shot{
		ID: shotID, URL: plugins.URL(id, "image/"+shotID),
		Width: cfg.Width, Height: cfg.Height, Scale: pixelsPerPoint(data),
	}
	p.image = data
	shot := p.current
	p.mu.Unlock()
	if p.cfg.Open != nil {
		p.cfg.Open(shot)
	}
	return nil
}

// Discard は、注釈の画面を閉じたときに呼ぶ。持っていた画像を手放す。
func (p *Plugin) Discard(shotID string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.current.ID == shotID {
		p.current, p.image = Shot{}, nil
	}
}

func (p *Plugin) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch {
	case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/image/"):
		p.mu.Lock()
		shotID, data := p.current.ID, p.image
		p.mu.Unlock()
		if len(data) == 0 || r.URL.Path != "/image/"+shotID {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(data)
	case r.Method == http.MethodPost && r.URL.Path == "/copy":
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxUpload))
		if err != nil {
			http.Error(w, "画像が大きすぎます。", http.StatusRequestEntityTooLarge)
			return
		}
		if _, err := png.DecodeConfig(bytes.NewReader(data)); err != nil {
			http.Error(w, "画像を読めませんでした。", http.StatusBadRequest)
			return
		}
		if p.cfg.CopyImage == nil {
			http.Error(w, "コピーできません。", http.StatusInternalServerError)
			return
		}
		p.mu.Lock()
		scale := p.current.Scale
		p.mu.Unlock()
		if err := p.cfg.CopyImage(withPixelsPerPoint(data, scale)); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.NotFound(w, r)
	}
}
