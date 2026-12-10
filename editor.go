package main

import (
	"math"
	"strconv"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"minilauncher/internal/native"
	"minilauncher/plugins/screenshot"
)

// editor は、スクリーンショットに注釈を入れるウィンドウの出し入れを受け持つ。
//
// 出すときは、まず隠したまま大きさを合わせて、画面に "shot" で画像を渡す。画面が描き終えて
// EditorReady を呼んだら見せる（WebView は隠れている間は描き直さないので、先に見せると
// 前回の画像が一瞬見える）。画面から返事がなくても、少し待ったら見せる。
type editor struct {
	app     *application.App
	window  *application.WebviewWindow
	discard func(shotID string)

	mu       sync.Mutex
	opens    int
	open     *editorShot
	revealed bool
}

type editorShot struct {
	screenshot.Shot
	// Token は、出すたびに進める番号。画面は、閉じるときなどにこれを添える。
	Token int `json:"token"`
}

const editorRevealTimeout = 700 * time.Millisecond

// editorSize は、画像を等倍で出せるウィンドウの大きさを返す。画面に収まらないときは、画面のほうに合わせる
// （画像は、注釈の画面が縮めて出す）。
func editorSize(shot screenshot.Shot, areaWidth, areaHeight int) (width, height int) {
	scale := shot.Scale
	if scale <= 0 {
		scale = 1
	}
	fit := func(pixels, chrome, least, most int) int {
		return max(least, min(int(math.Ceil(float64(pixels)/scale))+chrome, most))
	}
	width = fit(shot.Width, 2*editorPadding, editorMinWidth, areaWidth*9/10)
	height = fit(shot.Height, 2*editorPadding+editorToolbarHeight+editorFooterHeight, editorMinHeight, areaHeight*9/10)
	return width, height
}

func (e *editor) show(shot screenshot.Shot) {
	var displayID uint32
	application.InvokeSync(func() { displayID = native.MouseDisplayID() })
	screen := e.app.Screen.GetByID(strconv.FormatUint(uint64(displayID), 10))
	if screen == nil {
		screen = e.app.Screen.GetPrimary()
	}
	if shot.Scale <= 0 && screen != nil {
		shot.Scale = float64(screen.ScaleFactor)
	}
	if screen != nil {
		area := screen.WorkArea
		width, height := editorSize(shot, area.Width, area.Height)
		e.window.SetSize(width, height)
		e.window.SetPosition(area.X+(area.Width-width)/2, area.Y+(area.Height-height)/2)
	}

	e.mu.Lock()
	e.opens++
	token := e.opens
	previous := e.open
	current := &editorShot{Shot: shot, Token: token}
	e.open, e.revealed = current, false
	e.mu.Unlock()
	if previous != nil && previous.ID != shot.ID {
		e.discard(previous.ID)
	}

	e.app.Event.Emit("shot", current)
	time.AfterFunc(editorRevealTimeout, func() { e.reveal(token) })
}

func (e *editor) reveal(token int) {
	e.mu.Lock()
	if e.open == nil || e.open.Token != token || e.revealed {
		e.mu.Unlock()
		return
	}
	e.revealed = true
	e.mu.Unlock()
	e.front()
}

func (e *editor) front() {
	e.window.Show()
	e.window.Focus()
	application.InvokeSync(func() { native.FocusWebview(e.window.NativeWindow()) })
}

func (e *editor) close(token int) {
	e.mu.Lock()
	shot := e.open
	if shot == nil || shot.Token != token {
		e.mu.Unlock()
		return
	}
	e.open = nil
	e.mu.Unlock()
	e.window.Hide()
	e.discard(shot.ID)
}

func (e *editor) current() *editorShot {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.open
}

// hide は、撮る間だけウィンドウを隠す。出していなければ何もしない。返した関数で元に戻す。
func (e *editor) hide() (restore func()) {
	e.mu.Lock()
	shown := e.open != nil && e.revealed
	token := e.opens
	e.mu.Unlock()
	if !shown {
		return func() {}
	}
	e.window.Hide()
	return func() {
		e.mu.Lock()
		same := e.open != nil && e.open.Token == token
		e.mu.Unlock()
		if same {
			e.front()
		}
	}
}
