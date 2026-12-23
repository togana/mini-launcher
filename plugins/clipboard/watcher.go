package clipboard

import (
	"context"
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
	// 上限を超えるものは読まずに、空の値を返す。文字は、上限を超えたことも返す。
	ReadString(maxBytes int) (text string, tooLarge bool)
	ReadImagePNG(maxBytes, maxPixels int) []byte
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

	wait func(time.Duration)

	mu     sync.Mutex
	primed bool
	last   int64
}

// コピーに気づいてから、中身を見るまでの待ち時間。番号はクリップボードを空にした時点で進み、
// 中身や「残さない」印は、そのあとで1つずつ載る。
const settleDelay = 100 * time.Millisecond

func NewWatcher(pb Pasteboard, store *Store, interval time.Duration) *Watcher {
	if interval <= 0 {
		interval = 500 * time.Millisecond
	}
	return &Watcher{pb: pb, store: store, interval: interval, wait: time.Sleep}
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
	return w.capture(n)
}

// capture は、番号 n のコピーを履歴に残す。
// 残す直前にもう一度 mayUse で確かめ、だめなら捨てる（別のコピーに変わったのなら、次の Poll が読む）。
func (w *Watcher) capture(n int64) bool {
	// 待つあいだに別のアプリへ切り替わることがあるので、コピー元は先に見ておく。
	app := w.pb.FrontmostApp()
	w.wait(settleDelay)
	info := w.pb.Contents()
	if info.Concealed {
		return false
	}
	opts := w.store.opts

	var text string
	if info.HasString {
		text, _ = w.pb.ReadString(opts.MaxTextBytes)
	}

	if info.HasImage && !isTextCopy(info, text) {
		if png := w.pb.ReadImagePNG(opts.MaxImageBytes, maxImagePixels); len(png) > 0 {
			if !mayUse(w.pb, n) {
				return false
			}
			if ok, err := w.store.AddImage(png, app); ok && err == nil {
				return true
			}
		}
	}
	if info.HasFileURL {
		if paths := w.pb.ReadFilePaths(); len(paths) > 0 {
			if !mayUse(w.pb, n) {
				return false
			}
			return w.store.AddText(strings.Join(paths, "\n"), app)
		}
	}
	if !mayUse(w.pb, n) {
		return false
	}
	return w.store.AddText(text, app)
}

// mayUse は、番号 n のときに読んだ中身を使ってよいかを、読んだあとで確かめる。
// 「残さない」印の確認と中身の読み出しは別々の呼び出しなので、そのあいだに別のコピーに変わることも、
// 同じコピーに印が足されることもある。印を足しても番号は変わらないので、両方を見る。
func mayUse(pb Pasteboard, n int64) bool {
	return !pb.Contents().Concealed && pb.ChangeCount() == n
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

func (w *Watcher) WriteImage(png []byte, source string) (recorded bool, err error) {
	w.mu.Lock()
	n, err := w.pb.WriteImagePNG(png)
	if err == nil {
		w.last, w.primed = n, true
	}
	w.mu.Unlock()
	if err != nil {
		return false, err
	}
	// 履歴に残せない大きさでも、クリップボードには入っているので失敗にはしない。
	recorded, _ = w.store.AddImage(png, source)
	return recorded, nil
}

func (w *Watcher) CopyToPasteboard(id string) error {
	e, ok := w.store.Get(id)
	if !ok {
		return errNotFound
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
