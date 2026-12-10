//go:build darwin && cgo

package native

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework Cocoa

#include <stdlib.h>
#include "native_darwin.h"
*/
import "C"

import (
	"strings"
	"unsafe"
)

// goString は malloc された C 文字列を Go の文字列にして解放する。
func goString(p *C.char) string {
	if p == nil {
		return ""
	}
	defer C.free(unsafe.Pointer(p))
	return C.GoString(p)
}

// goBytes は malloc されたバッファを Go の []byte にコピーして解放する。
func goBytes(p unsafe.Pointer, n C.size_t) []byte {
	if p == nil {
		return nil
	}
	defer C.free(p)
	return C.GoBytes(p, C.int(n))
}

// ---- ペーストボード ----

// ChangeCount はクリップボードの内容が変わるたびに増える番号を返す。
func ChangeCount() int64 { return int64(C.ml_pb_change_count()) }

// PasteboardInfo は載っているデータの種類を返す（中身は読まない）。
func PasteboardInfo() Info {
	var ci C.ml_pb_info
	C.ml_pb_get_info(&ci)
	return Info{
		HasString:   ci.has_string != 0,
		HasImage:    ci.has_image != 0,
		HasFileURL:  ci.has_file_url != 0,
		HasRichText: ci.has_rich_text != 0,
		Concealed:   ci.concealed != 0,
	}
}

// ReadString はプレーンテキストを返す。なければ空文字。
func ReadString() string { return goString(C.ml_pb_read_string()) }

// ReadImagePNG は画像を PNG で返す。なければ nil。
func ReadImagePNG() []byte {
	var n C.size_t
	p := C.ml_pb_read_png(&n)
	return goBytes(p, n)
}

// ReadFilePaths は Finder でコピーされたファイルのパスを返す。
func ReadFilePaths() []string {
	s := goString(C.ml_pb_read_file_paths())
	if s == "" {
		return nil
	}
	return strings.Split(s, "\n")
}

// WriteString はテキストをクリップボードに書き、書き込み後の ChangeCount を返す。
func WriteString(s string) int64 {
	cs := C.CString(s)
	defer C.free(unsafe.Pointer(cs))
	return int64(C.ml_pb_write_string(cs))
}

// WriteImagePNG は PNG 画像をクリップボードに書き、書き込み後の ChangeCount を返す。
func WriteImagePNG(png []byte) int64 {
	if len(png) == 0 {
		return ChangeCount()
	}
	return int64(C.ml_pb_write_png(unsafe.Pointer(&png[0]), C.size_t(len(png))))
}

// ---- アプリ情報 ----

// FrontmostAppName は最前面のアプリの名前を返す。
func FrontmostAppName() string { return goString(C.ml_frontmost_app_name()) }

// DisplayName は Finder に表示される（ローカライズされた）名前を返す。
func DisplayName(path string) string {
	cp := C.CString(path)
	defer C.free(unsafe.Pointer(cp))
	return goString(C.ml_display_name(cp))
}

// IconPNG は path のアイコンを pixels 四方の PNG で返す。
func IconPNG(path string, pixels int) []byte {
	cp := C.CString(path)
	defer C.free(unsafe.Pointer(cp))
	var n C.size_t
	p := C.ml_icon_png(cp, C.int(pixels), &n)
	return goBytes(p, n)
}

// ---- プロセス ----

// DisableAppNap は、裏で動いている間もタイマーが間引かれないようにする
// （クリップボードの確認を一定間隔で続けるため）。
func DisableAppNap() { C.ml_disable_app_nap() }

// ---- ウィンドウまわり（メインスレッドから呼ぶこと） ----

// MouseDisplayID はマウスカーソルがあるディスプレイの ID を返す。不明なら 0。
func MouseDisplayID() uint32 { return uint32(C.ml_mouse_display_id()) }

// FocusWebview は NSWindow 内の WebView をキー入力の受け手にする。
func FocusWebview(nsWindow unsafe.Pointer) { C.ml_focus_webview(nsWindow) }
