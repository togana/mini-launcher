// Package native は macOS の API（AppKit）を呼ぶ薄い層。
//
// 実装は native_darwin.m（Objective-C）にあり、native_darwin.go が cgo 経由で
// Go の関数として公開する。macOS 以外や cgo 無効時は native_stub.go の
// 何もしない実装が使われる（ロジック部分のテストを他OSでも回せるようにするため）。
package native

// Info はペーストボードに載っているデータの種類。中身を読まずに取得できる。
type Info struct {
	HasString   bool
	HasImage    bool
	HasFileURL  bool
	HasRichText bool
	Concealed   bool
}
