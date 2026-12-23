package clipboard

import (
	"sync"

	"minilauncher/internal/native"
)

// System は、この Mac のクリップボード。
// 監視とコピーが別々の goroutine から読み書きするので、1回ずつ順に行う。
func System() Pasteboard { return systemPasteboard{} }

type systemPasteboard struct{}

var systemMu sync.Mutex

func locked[T any](call func() T) T {
	systemMu.Lock()
	defer systemMu.Unlock()
	return call()
}

func (systemPasteboard) ChangeCount() int64 { return locked(native.ChangeCount) }
func (systemPasteboard) Contents() Contents {
	return Contents(locked(native.PasteboardInfo))
}
func (systemPasteboard) ReadString(maxBytes int) (text string, tooLarge bool) {
	systemMu.Lock()
	defer systemMu.Unlock()
	return native.ReadString(maxBytes)
}
func (systemPasteboard) ReadImagePNG(maxBytes, maxPixels int) []byte {
	return locked(func() []byte { return native.ReadImagePNG(maxBytes, maxPixels) })
}
func (systemPasteboard) ReadFilePaths() []string { return locked(native.ReadFilePaths) }
func (systemPasteboard) WriteString(s string) (int64, error) {
	systemMu.Lock()
	defer systemMu.Unlock()
	return native.WriteString(s)
}
func (systemPasteboard) WriteImagePNG(b []byte) (int64, error) {
	systemMu.Lock()
	defer systemMu.Unlock()
	return native.WriteImagePNG(b, maxImagePixels)
}
func (systemPasteboard) FrontmostApp() string { return native.FrontmostAppName() }
