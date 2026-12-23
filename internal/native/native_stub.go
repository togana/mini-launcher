//go:build !darwin || !cgo

package native

import "unsafe"

func ChangeCount() int64                       { return 0 }
func PasteboardInfo() Info                     { return Info{} }
func ReadString(int) (string, bool)            { return "", false }
func ReadImagePNG(int, int) []byte             { return nil }
func ReadFilePaths() []string                  { return nil }
func WriteString(string) (int64, error)        { return 0, nil }
func WriteImagePNG([]byte, int) (int64, error) { return 0, nil }
func FrontmostAppName() string                 { return "" }
func DisplayName(string) string                { return "" }
func IconPNG(string, int) []byte               { return nil }
func DisableAppNap()                           {}
func LockScreen() error                        { return errLock }
func MouseDisplayID() uint32                   { return 0 }
func FocusWebview(nsWindow unsafe.Pointer)     {}
func AcceptFirstMouse(unsafe.Pointer)          {}
