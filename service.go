package main

import (
	"strconv"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"minilauncher/internal/backend"
	"minilauncher/internal/native"
	"minilauncher/plugins/clipboard"
)

// 画面のモードは、ビューの ID（ランチャーは backend.LauncherID、タブはプラグインの ID）か、
// 設定画面を表すこの値。frontend/app.js と同じ文字列を使う。
const modeSettings = "settings"

// Service は Wails に登録する窓口。
//
// 埋め込んだ backend.Backend の公開メソッド（Views, Search, Run, …）が、
// JavaScript から wails.Call.ByName("main.Service.<メソッド名>", ...) で呼べるようになる。
// このファイルには、ウィンドウの出し入れなど Wails に依存する部分だけを置いている。
type Service struct {
	*backend.Backend

	app    *application.App
	window *application.WebviewWindow

	mu    sync.Mutex
	mode  string // 画面がいま表示しているモード
	shows int    // show を呼んだ回数。hideSoon が「その後に開き直されたか」を知るために使う
}

// setMode は、画面側でモードが切り替わったとき（Tab や ⌘, など）に呼ばれる。
func (s *Service) setMode(mode string) {
	s.mu.Lock()
	s.mode = mode
	s.mu.Unlock()
}

// resumeHotkeys は、設定画面でキーを記録するために外したショートカットを元に戻す。
// ウィンドウを出すとき・隠すときに毎回呼んで、外れたまま呼び出せなくなるのを防ぐ。
// Wails がメインスレッドから呼んでくる場面でも使えるよう、別の goroutine で行う
// （登録はメインスレッドでの処理を待つので、メインスレッドの中で待つと固まる）。
func (s *Service) resumeHotkeys() {
	go s.ResumeShortcuts()
}

// toggle はホットキーから呼ばれる。同じモードで表示中なら閉じ、そうでなければ表示する。
func (s *Service) toggle(mode string) {
	s.mu.Lock()
	same := s.mode == mode
	s.mu.Unlock()
	if same && s.window.IsVisible() {
		// 画面側に閉じてもらう（中身を空にしてから隠すため。frontend/app.js の closePanel）。
		s.app.Event.Emit("hide")
		s.hideSoon(true)
		return
	}
	s.show(mode)
}

// hideSoon は少し待ってからウィンドウを隠す。
// 通常は画面側が先に Hide を呼ぶので、これは画面側が応答しなかったときの保険。
// その間に開き直されていたら何もしない。force が false のときは、
// ウィンドウがキー入力を受けている（フォーカスが戻っている）場合も何もしない。
func (s *Service) hideSoon(force bool) {
	s.mu.Lock()
	shows := s.shows
	s.mu.Unlock()
	time.AfterFunc(250*time.Millisecond, func() {
		s.mu.Lock()
		reopened := s.shows != shows
		s.mu.Unlock()
		if reopened || (!force && s.window.IsFocused()) {
			return
		}
		s.window.Hide()
		s.ResumeShortcuts()
	})
}

// show はマウスカーソルのあるディスプレイにウィンドウを出し、キー入力を受けられるようにする。
func (s *Service) show(mode string) {
	s.mu.Lock()
	s.mode = mode
	s.shows++
	s.mu.Unlock()
	s.resumeHotkeys()

	// 表示位置: 横は中央、縦は少し上寄り（Spotlight と同じくらい）。
	var displayID uint32
	application.InvokeSync(func() { displayID = native.MouseDisplayID() })
	if screen := s.app.Screen.GetByID(strconv.FormatUint(uint64(displayID), 10)); screen != nil {
		area := screen.WorkArea
		x := area.X + (area.Width-windowWidth)/2
		y := area.Y + (area.Height-windowHeight)/4
		s.window.SetPosition(x, y)
	}

	// 先に中身を切り替えてから表示する（前回の表示が一瞬見えるのを防ぐ）。
	s.app.Event.Emit("show", mode)
	s.window.Show()
	s.window.Focus()
	// クリックしなくても文字を打てるように、WebView を入力の受け手にする。
	application.InvokeSync(func() { native.FocusWebview(s.window.NativeWindow()) })
}

// macPasteboard は clipboard.Pasteboard を macOS の API で実装する。
//
// クリップボードは、監視（0.5 秒ごと）と、画面からの操作（履歴の書き戻し、変換の読み取りなど）の
// 両方から触られる。別々の goroutine から同時に呼び出さないよう、1つずつ順番に行う。
type macPasteboard struct{}

var pasteboardMu sync.Mutex

// locked は、クリップボードへの操作 call を、ほかの操作と重ならないように行う。
func locked[T any](call func() T) T {
	pasteboardMu.Lock()
	defer pasteboardMu.Unlock()
	return call()
}

func (macPasteboard) ChangeCount() int64 { return locked(native.ChangeCount) }
func (macPasteboard) Contents() clipboard.Contents {
	return clipboard.Contents(locked(native.PasteboardInfo))
}
func (macPasteboard) ReadString() string      { return locked(native.ReadString) }
func (macPasteboard) ReadImagePNG() []byte    { return locked(native.ReadImagePNG) }
func (macPasteboard) ReadFilePaths() []string { return locked(native.ReadFilePaths) }
func (macPasteboard) WriteString(s string) int64 {
	return locked(func() int64 { return native.WriteString(s) })
}
func (macPasteboard) WriteImagePNG(b []byte) int64 {
	return locked(func() int64 { return native.WriteImagePNG(b) })
}
func (macPasteboard) FrontmostApp() string { return native.FrontmostAppName() }
