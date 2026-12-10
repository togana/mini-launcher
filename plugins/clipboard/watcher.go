package clipboard

import (
	"context"
	"errors"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
)

type Contents struct {
	HasString   bool
	HasImage    bool
	HasFileURL  bool
	HasRichText bool
	Concealed   bool
}

type Pasteboard interface {
	ChangeCount() int64
	Contents() Contents
	ReadString() string
	ReadImagePNG() []byte
	ReadFilePaths() []string
	WriteString(s string) (int64, error)
	WriteImagePNG(png []byte) (int64, error)
	FrontmostApp() string
}

// macOSにはクリップボード変更の通知がないため、番号（ChangeCount）のポーリングで検知する。
type Watcher struct {
	pb       Pasteboard
	store    *Store
	interval time.Duration

	OnChange func()

	mu     sync.Mutex
	primed bool
	last   int64
}

func NewWatcher(pb Pasteboard, store *Store, interval time.Duration) *Watcher {
	if interval <= 0 {
		interval = 500 * time.Millisecond
	}
	return &Watcher{pb: pb, store: store, interval: interval}
}

func (w *Watcher) Run(ctx context.Context) {
	t := time.NewTicker(w.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if w.Poll() && w.OnChange != nil {
				w.OnChange()
			}
		}
	}
}

func (w *Watcher) Poll() bool {
	w.mu.Lock()
	n := w.pb.ChangeCount()
	changed := w.primed && n != w.last
	w.primed, w.last = true, n
	w.mu.Unlock()
	if !changed {
		return false
	}
	return w.capture()
}

func (w *Watcher) capture() bool {
	info := w.pb.Contents()
	if info.Concealed {
		return false
	}
	app := w.pb.FrontmostApp()

	var text string
	if info.HasString {
		text = w.pb.ReadString()
	}

	if info.HasImage && !isTextCopy(info, text) {
		if png := w.pb.ReadImagePNG(); len(png) > 0 {
			if ok, err := w.store.AddImage(png, app); ok && err == nil {
				return true
			}
		}
	}
	if info.HasFileURL {
		if paths := w.pb.ReadFilePaths(); len(paths) > 0 {
			return w.store.AddText(strings.Join(paths, "\n"), app)
		}
	}
	return w.store.AddText(text, app)
}

// Excel や Word、Keynote などは文字をコピーしても見た目の画像を一緒に載せるので、
// 画像を優先すると表のセルが画像として記録されてしまう。そこで
// 「プレーンテキスト＋リッチテキスト(RTF/HTML)がそろっていればテキストのコピー」とみなす。
// ただしブラウザの「画像をコピー」は画像のURLだけを文字列として添えることがあるため、
// 文字列がURL1個だけの場合は画像のコピーとして扱う。
func isTextCopy(info Contents, text string) bool {
	t := strings.TrimSpace(text)
	if !info.HasString || !info.HasRichText || t == "" {
		return false
	}
	return !isSingleURL(t)
}

func isSingleURL(s string) bool {
	if strings.ContainsAny(s, " \t\r\n") {
		return false
	}
	u, err := url.Parse(s)
	if err != nil {
		return false
	}
	switch u.Scheme {
	case "http", "https", "file", "data", "blob":
		return true
	}
	return false
}

func (w *Watcher) WriteText(text, source string) (recorded bool, err error) {
	w.mu.Lock()
	n, err := w.pb.WriteString(text)
	if err == nil {
		w.last, w.primed = n, true
	}
	w.mu.Unlock()
	if err != nil {
		return false, err
	}
	return w.store.AddText(text, source), nil
}

func (w *Watcher) CopyToPasteboard(id string) error {
	e, ok := w.store.Get(id)
	if !ok {
		return errors.New("履歴に見つかりません")
	}
	var png []byte
	if e.Kind == KindImage {
		data, err := os.ReadFile(w.store.ImagePath(e.ID))
		if err != nil {
			return err
		}
		png = data
	}

	w.mu.Lock()
	var n int64
	var err error
	if e.Kind == KindImage {
		n, err = w.pb.WriteImagePNG(png)
	} else {
		n, err = w.pb.WriteString(e.Text)
	}
	if err == nil {
		w.last, w.primed = n, true
	}
	w.mu.Unlock()
	if err != nil {
		return err
	}

	w.store.Touch(id)
	return nil
}
