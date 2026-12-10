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

// Contents はペーストボードに今どんな種類のデータが載っているか。
// 中身を読まずに種類だけで判定できる情報をまとめている。
type Contents struct {
	HasString   bool // プレーンテキスト
	HasImage    bool // PNG / TIFF などの画像
	HasFileURL  bool // Finderでコピーしたファイル
	HasRichText bool // RTF / HTML（テキストとしてコピーされた目印）
	Concealed   bool // パスワードマネージャー等が「履歴に残さないで」と印を付けたもの
}

// Pasteboard はシステムのクリップボードへの最小限の操作。
// macOSでは internal/native がこれを実装し、テストでは偽物を差し込む。
type Pasteboard interface {
	// ChangeCount は内容が変わるたびに増える番号を返す（中身は読まない）。
	ChangeCount() int64
	Contents() Contents
	ReadString() string
	// ReadImagePNG は画像を PNG に変換して返す。画像がなければ nil。
	ReadImagePNG() []byte
	ReadFilePaths() []string
	// WriteString / WriteImagePNG は書き込み後の ChangeCount を返す。
	WriteString(s string) int64
	WriteImagePNG(png []byte) int64
	// FrontmostApp は最前面のアプリ名を返す（コピー元の表示用。不明なら空）。
	FrontmostApp() string
}

// Watcher はペーストボードを定期的に見て、変化があれば Store に記録する。
// macOSにはクリップボード変更の通知がないため、番号（ChangeCount）のポーリングで検知する。
type Watcher struct {
	pb       Pasteboard
	store    *Store
	interval time.Duration

	// OnChange は履歴が増えたときに呼ばれる（任意）。
	OnChange func()

	mu     sync.Mutex
	primed bool
	last   int64
}

// NewWatcher は Watcher を作る。interval が 0 以下なら 500ms。
func NewWatcher(pb Pasteboard, store *Store, interval time.Duration) *Watcher {
	if interval <= 0 {
		interval = 500 * time.Millisecond
	}
	return &Watcher{pb: pb, store: store, interval: interval}
}

// Run は ctx が終わるまで監視を続ける。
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

// Poll は1回分のチェックを行い、履歴に追加したら true を返す。
// 初回は現在の番号を覚えるだけで、起動前からあった内容は取り込まない。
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

	// 1. 画像（テキストのコピーに添えられた見た目用の画像は除く）
	if info.HasImage && !isTextCopy(info, text) {
		if png := w.pb.ReadImagePNG(); len(png) > 0 {
			if ok, err := w.store.AddImage(png, app); ok && err == nil {
				return true
			}
		}
	}
	// 2. Finder でコピーしたファイルは、ファイル名だけでなくパスを残す
	if info.HasFileURL {
		if paths := w.pb.ReadFilePaths(); len(paths) > 0 {
			return w.store.AddText(strings.Join(paths, "\n"), app)
		}
	}
	// 3. テキスト
	return w.store.AddText(text, app)
}

// isTextCopy は「画像も載っているが、実体はテキストのコピー」かどうかを判定する。
//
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

// WriteText は text をクリップボードに入れて、履歴の先頭にも記録する。
// このアプリ自身が作った文字（計算結果・変換結果など）をコピーするときに使う。
// source は「コピー元」として残す名前。履歴に記録できたら true を返す
// （大きすぎる文字などは、クリップボードには入るが履歴には残らない）。
// Poll が同じ内容を「最前面のアプリからのコピー」として拾い直さないよう、番号を覚えておく。
func (w *Watcher) WriteText(text, source string) bool {
	w.mu.Lock()
	w.last = w.pb.WriteString(text)
	w.primed = true
	w.mu.Unlock()
	return w.store.AddText(text, source)
}

// CopyToPasteboard は履歴の1件をクリップボードに書き戻し、その1件を先頭に移す。
// 自分で書き込んだ分は Poll が新しいコピーとして拾わないよう、番号を覚えておく。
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
	if e.Kind == KindImage {
		w.last = w.pb.WriteImagePNG(png)
	} else {
		w.last = w.pb.WriteString(e.Text)
	}
	w.primed = true
	w.mu.Unlock()

	w.store.Touch(id)
	return nil
}
