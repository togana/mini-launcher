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
	"errors"
	"strings"
	"unsafe"
)

func goString(p *C.char) string {
	if p == nil {
		return ""
	}
	defer C.free(unsafe.Pointer(p))
	return C.GoString(p)
}

func goBytes(p unsafe.Pointer, n C.size_t) []byte {
	if p == nil {
		return nil
	}
	defer C.free(p)
	return C.GoBytes(p, C.int(n))
}

func ChangeCount() int64 { return int64(C.ml_pb_change_count()) }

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

func ReadString() string { return goString(C.ml_pb_read_string()) }

func ReadImagePNG() []byte {
	var n C.size_t
	p := C.ml_pb_read_png(&n)
	return goBytes(p, n)
}

func ReadFilePaths() []string {
	s := goString(C.ml_pb_read_file_paths())
	if s == "" {
		return nil
	}
	return strings.Split(s, "\n")
}

var errWrite = errors.New("クリップボードに書き込めませんでした。")

func written(n C.long) (int64, error) {
	if n < 0 {
		return 0, errWrite
	}
	return int64(n), nil
}

func WriteString(s string) (int64, error) {
	cs := C.CString(s)
	defer C.free(unsafe.Pointer(cs))
	return written(C.ml_pb_write_string(cs))
}

func WriteImagePNG(png []byte) (int64, error) {
	if len(png) == 0 {
		return 0, errWrite
	}
	return written(C.ml_pb_write_png(unsafe.Pointer(&png[0]), C.size_t(len(png))))
}

func FrontmostAppName() string { return goString(C.ml_frontmost_app_name()) }

func DisplayName(path string) string {
	cp := C.CString(path)
	defer C.free(unsafe.Pointer(cp))
	return goString(C.ml_display_name(cp))
}

func IconPNG(path string, pixels int) []byte {
	cp := C.CString(path)
	defer C.free(unsafe.Pointer(cp))
	var n C.size_t
	p := C.ml_icon_png(cp, C.int(pixels), &n)
	return goBytes(p, n)
}

func DisableAppNap() { C.ml_disable_app_nap() }

func MouseDisplayID() uint32 { return uint32(C.ml_mouse_display_id()) }

func FocusWebview(nsWindow unsafe.Pointer) { C.ml_focus_webview(nsWindow) }
