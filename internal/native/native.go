package native

import "errors"

type Info struct {
	HasString   bool
	HasImage    bool
	HasFileURL  bool
	HasRichText bool
	Concealed   bool
}

var errLock = errors.New("画面をロックできませんでした。")
