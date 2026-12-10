//go:build !darwin || !cgo

package native

import "unsafe"

// macOS 以外（または cgo 無効）向けの何もしない実装。
// アプリ本体は macOS 専用だが、ロジック部分のテストを他の環境でも
// 実行できるようにするために置いている。

func ChangeCount() int64                   { return 0 }
func PasteboardInfo() Info                 { return Info{} }
func ReadString() string                   { return "" }
func ReadImagePNG() []byte                 { return nil }
func ReadFilePaths() []string              { return nil }
func WriteString(string) int64             { return 0 }
func WriteImagePNG([]byte) int64           { return 0 }
func FrontmostAppName() string             { return "" }
func DisplayName(string) string            { return "" }
func IconPNG(string, int) []byte           { return nil }
func DisableAppNap()                       {}
func MouseDisplayID() uint32               { return 0 }
func FocusWebview(nsWindow unsafe.Pointer) {}
