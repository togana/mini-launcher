// Package hotkeys はグローバルショートカットの設定を管理する。
//
//   - shortcut.go: ショートカットの文字列（"Ctrl+Option+V" など）の解釈と、使えるかどうかの判定
//   - manager.go:  設定の保存と、実行中の登録し直し
//
// OS への登録は Registrar インターフェース越しに行うので、このパッケージ自体は
// GUI フレームワークに依存せず、単体でテストできる。
package hotkeys

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// Shortcut は修飾キーとキー1つの組み合わせ。
type Shortcut struct {
	Ctrl, Option, Shift, Cmd bool
	Key                      string // "A"〜"Z"、"0"〜"9"、"Space"、"F1"〜"F20"
}

// Parse は "Ctrl+Option+V" のような文字列を解釈する。
// 大文字小文字と修飾キーの順番は問わない。
func Parse(s string) (Shortcut, error) {
	var sc Shortcut
	parts := strings.Split(s, "+")
	for i, part := range parts {
		part = strings.TrimSpace(part)
		if i == len(parts)-1 {
			key, ok := normalizeKey(part)
			if !ok {
				return Shortcut{}, errors.New("このキーは使えません。英数字・Space・F1〜F20 が使えます。")
			}
			sc.Key = key
			break
		}
		switch strings.ToLower(part) {
		case "ctrl", "control":
			sc.Ctrl = true
		case "option", "alt":
			sc.Option = true
		case "shift":
			sc.Shift = true
		case "cmd", "command":
			sc.Cmd = true
		default:
			return Shortcut{}, fmt.Errorf("修飾キー %q は使えません。", part)
		}
	}
	return sc, nil
}

func normalizeKey(key string) (string, bool) {
	upper := strings.ToUpper(key)
	switch {
	case len(upper) == 1 && (upper[0] >= 'A' && upper[0] <= 'Z' || upper[0] >= '0' && upper[0] <= '9'):
		return upper, true
	case upper == "SPACE":
		return "Space", true
	case len(upper) >= 2 && upper[0] == 'F':
		// "F01" のような書き方は受け付けない（Atoi は通してしまうので桁を見る）。
		if n, err := strconv.Atoi(upper[1:]); err == nil && n >= 1 && n <= 20 && upper[1] != '0' {
			return upper, true
		}
	}
	return "", false
}

func (s Shortcut) isFunctionKey() bool { return len(s.Key) >= 2 && s.Key[0] == 'F' }
func (s Shortcut) isLetter() bool      { return len(s.Key) == 1 && s.Key[0] >= 'A' }
func (s Shortcut) isDigit() bool       { return len(s.Key) == 1 && s.Key[0] <= '9' }

// Validate は、グローバルショートカットとして使ってよい組み合わせかを判定する。
//
// グローバルショートカットはどのアプリを使っていても先に横取りされるので、
// うっかり ⌘V などを登録すると、すべてのアプリで貼り付けができなくなる。
// そうした事故になる組み合わせはここで断る。
func (s Shortcut) Validate() error {
	if s.Key == "" {
		return errors.New("キーが指定されていません。")
	}
	if s.isFunctionKey() {
		return nil // F1〜F20 は単独でも使える
	}
	if !s.Ctrl && !s.Option && !s.Cmd {
		return errors.New("⌘ ⌃ ⌥ のいずれかと組み合わせてください。")
	}
	onlyCmd := s.Cmd && !s.Ctrl && !s.Option && !s.Shift
	onlyCtrl := s.Ctrl && !s.Cmd && !s.Option && !s.Shift
	if onlyCmd && (s.isLetter() || s.isDigit()) {
		return errors.New("⌘ と英数字だけの組み合わせは、コピーや貼り付けなどの操作と重なるので使えません。⌥ か ⇧ を足してください。")
	}
	if onlyCtrl && s.isLetter() {
		return errors.New("⌃ と英字だけの組み合わせは、ターミナルや文字入力の操作と重なるので使えません。⌥ か ⇧ を足してください。")
	}
	return nil
}

// String は保存や OS への登録に使う表記を返す（例: "Ctrl+Option+V"）。
// 修飾キーは macOS の表示順（⌃ ⌥ ⇧ ⌘）で並べる。
func (s Shortcut) String() string {
	var parts []string
	if s.Ctrl {
		parts = append(parts, "Ctrl")
	}
	if s.Option {
		parts = append(parts, "Option")
	}
	if s.Shift {
		parts = append(parts, "Shift")
	}
	if s.Cmd {
		parts = append(parts, "Cmd")
	}
	return strings.Join(append(parts, s.Key), "+")
}

// Keys は画面に出すためのキーの並びを返す（例: ["⌃", "⌥", "V"]）。
func (s Shortcut) Keys() []string {
	var keys []string
	if s.Ctrl {
		keys = append(keys, "⌃")
	}
	if s.Option {
		keys = append(keys, "⌥")
	}
	if s.Shift {
		keys = append(keys, "⇧")
	}
	if s.Cmd {
		keys = append(keys, "⌘")
	}
	return append(keys, s.Key)
}

// parseValid は Parse と Validate をまとめて行う。
func parseValid(s string) (Shortcut, error) {
	sc, err := Parse(s)
	if err != nil {
		return Shortcut{}, err
	}
	if err := sc.Validate(); err != nil {
		return Shortcut{}, err
	}
	return sc, nil
}
