package main

import (
	"strconv"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"minilauncher/internal/backend"
	"minilauncher/internal/native"
)

type Service struct {
	*backend.Backend

	app    *application.App
	window *application.WebviewWindow

	mu    sync.Mutex
	mode  string
	shows int
}

func (s *Service) setMode(mode string) {
	s.mu.Lock()
	s.mode = mode
	s.mu.Unlock()
}

// Wails がメインスレッドから呼んでくる場面でも使えるよう、別の goroutine で行う
// （登録はメインスレッドでの処理を待つので、メインスレッドの中で待つと固まる）。
func (s *Service) resumeHotkeys() {
	go s.ResumeShortcuts()
}

func (s *Service) toggle(mode string) {
	s.mu.Lock()
	same := s.mode == mode
	s.mu.Unlock()
	if same && s.window.IsVisible() {
		s.app.Event.Emit("hide")
		s.hideSoon(true)
		return
	}
	s.show(mode)
}

func (s *Service) hideSoon(evenIfFocused bool) {
	s.mu.Lock()
	shows := s.shows
	s.mu.Unlock()
	time.AfterFunc(250*time.Millisecond, func() {
		s.mu.Lock()
		reopened := s.shows != shows
		s.mu.Unlock()
		if reopened || (!evenIfFocused && s.window.IsFocused()) {
			return
		}
		s.window.Hide()
		s.ResumeShortcuts()
	})
}

func (s *Service) show(mode string) {
	s.mu.Lock()
	s.mode = mode
	s.shows++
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

	s.app.Event.Emit("show", mode)
	s.window.Show()
	s.window.Focus()
	application.InvokeSync(func() { native.FocusWebview(s.window.NativeWindow()) })
}
