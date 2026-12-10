package main

import (
	"strconv"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"minilauncher/internal/backend"
	"minilauncher/internal/native"
)

// Service は、ウィンドウを出す・隠すことを受け持つ。公開メソッドは JavaScript から呼べる。
//
// ウィンドウを開くたびに番号（shows）を1つ進めて、画面に "show" で渡す。
// 画面が閉じるときは、その番号を添えて Hide を呼ぶ。閉じる準備の間に開き直していれば番号が合わないので、
// 開いたばかりのウィンドウを隠さずに済む。どのビューを出しているかは画面だけが持つ。
type Service struct {
	*backend.Backend

	app    *application.App
	window *application.WebviewWindow
	editor *editor

	mu    sync.Mutex
	shows int
}

type shown struct {
	View  string `json:"view"`
	Token int    `json:"token"`
}

// Wails がメインスレッドから呼んでくる場面でも使えるよう、別の goroutine で行う
// （登録はメインスレッドでの処理を待つので、メインスレッドの中で待つと固まる）。
func (s *Service) resumeHotkeys() {
	go s.ResumeShortcuts()
}

// toggle はショートカットから呼ばれる。開いているときは、閉じるか別のビューに切り替えるかを画面に任せる。
func (s *Service) toggle(view string) {
	if s.window.IsVisible() {
		s.app.Event.Emit("toggle", view)
		return
	}
	s.show(view)
}

// Show は、開いている画面が別のビューを出し直してほしいときに呼ぶ。
func (s *Service) Show(view string) {
	s.show(view)
}

// Hide は、画面が閉じる準備（表示を空にする）を終えたあとに呼ぶ。token は "show" で受け取った番号。
func (s *Service) Hide(token int) {
	if !s.current(token) {
		return
	}
	s.window.Hide()
	s.ResumeShortcuts()
}

func (s *Service) current(token int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return token == s.shows
}

// hideUnlessRefocused は、フォーカスが外れたときに、少し待ってからまだ外れたままなら隠す。
// 画面が自分で閉じられなかったときの備え。
func (s *Service) hideUnlessRefocused() {
	s.mu.Lock()
	token := s.shows
	s.mu.Unlock()
	time.AfterFunc(250*time.Millisecond, func() {
		if s.window.IsFocused() {
			return
		}
		s.Hide(token)
	})
}

func (s *Service) show(view string) {
	s.mu.Lock()
	s.shows++
	token := s.shows
	s.mu.Unlock()
	s.resumeHotkeys()

	var displayID uint32
	application.InvokeSync(func() { displayID = native.MouseDisplayID() })
	if screen := s.app.Screen.GetByID(strconv.FormatUint(uint64(displayID), 10)); screen != nil {
		area := screen.WorkArea
		x := area.X + (area.Width-windowWidth)/2
		y := area.Y + (area.Height-windowHeight)/4
		s.window.SetPosition(x, y)
	}

	s.app.Event.Emit("show", shown{View: view, Token: token})
	s.window.Show()
	s.window.Focus()
	application.InvokeSync(func() { native.FocusWebview(s.window.NativeWindow()) })
}

// EditorShot は、注釈の画面が読み込まれたときに、いま出すべき画像を返す。なければ null。
func (s *Service) EditorShot() *editorShot {
	return s.editor.current()
}

// EditorReady は、注釈の画面が画像を描き終えたときに呼ぶ。token は "shot" で受け取った番号。
func (s *Service) EditorReady(token int) {
	s.editor.reveal(token)
}

// EditorClose は、注釈の画面が閉じる準備（表示を空にする）を終えたあとに呼ぶ。
func (s *Service) EditorClose(token int) {
	s.editor.close(token)
}

// hideForCapture は、スクリーンショットを撮る前に自分のウィンドウを画面から消す。
// 返した関数は、撮るのをやめたときに注釈の画面を元に戻す。
func (s *Service) hideForCapture() (restore func()) {
	restore = s.editor.hide()
	if !s.window.IsVisible() {
		return restore
	}
	// ランチャーには自分で閉じてもらう（表示を空にしてから隠れる）。返事がなければ、こちらで隠す。
	s.app.Event.Emit("close")
	for deadline := time.Now().Add(400 * time.Millisecond); time.Now().Before(deadline) && s.window.IsVisible(); {
		time.Sleep(10 * time.Millisecond)
	}
	if s.window.IsVisible() {
		s.window.Hide()
		s.resumeHotkeys()
	}
	return restore
}
