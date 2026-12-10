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

const modeSettings = "settings"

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

type macPasteboard struct{}

var pasteboardMu sync.Mutex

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
