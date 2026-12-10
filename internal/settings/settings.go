// Package settings は設定ファイル（settings.json）の読み書きを担当する。
//
// ファイルは「セクション」の集まりで、設定画面から変えられる値はすべてここに入る:
//
//	{
//	  "shortcuts": { "launcher": "Option+Space", "clipboard": "Ctrl+Option+V" },
//	  "clipboard": { "maxEntries": 200, "keepDays": 0 }
//	}
//
// "shortcuts" はグローバルショートカット（internal/hotkeys が使う）。それ以外は
// プラグインごとの設定で、セクション名がプラグインの ID になる。各セクションの
// 中身をどう解釈するか・どの範囲の値を受け付けるかは、使う側が決める。
//
// アプリを終了した状態なら、手で書き換えてもよい。
package settings

import (
	"encoding/json"
	"os"
	"sync"
)

// File は設定ファイル1つを表す。複数の goroutine から使ってよい。
type File struct {
	path string

	mu       sync.Mutex
	sections map[string]json.RawMessage
}

// Open は path の設定ファイルを読む。ファイルがない・壊れている場合も失敗にはせず、
// 何も保存されていないものとして扱う。
func Open(path string) *File {
	f := &File{path: path, sections: map[string]json.RawMessage{}}
	if raw, err := os.ReadFile(path); err == nil {
		var sections map[string]json.RawMessage
		if json.Unmarshal(raw, &sections) == nil && sections != nil {
			f.sections = sections
		}
	}
	return f
}

// Load はセクション name の内容を v（構造体や map へのポインタ）に読み込む。
//
// ファイルにない項目は v の値をそのまま残すので、先に既定値を入れておけばよい。
// 型の合わない項目は飛ばして、読める項目だけを入れる。値が範囲に収まっているかの
// 確認は呼び出し側で行うこと（手で書き換えられたファイルには何でも入りうる）。
func (f *File) Load(name string, v any) {
	f.mu.Lock()
	raw := f.sections[name]
	f.mu.Unlock()
	if raw != nil {
		_ = json.Unmarshal(raw, v)
	}
}

// Save はセクション name を v の内容で置き換えて、ファイルに保存する。
// ほかのセクションはそのまま残る。
//
// 保存に失敗した場合も、メモリ上の内容（Load で返る値）は置き換わったままにする
// （画面に出す値を、すでに反映済みの動作と食い違わせないため）。
func (f *File) Save(name string, v any) error {
	section, err := json.Marshal(v)
	if err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sections[name] = section

	raw, err := json.MarshalIndent(f.sections, "", "  ")
	if err != nil {
		return err
	}
	// 書きかけのファイルが残らないよう、別名で書いてから置き換える。
	tmp := f.path + ".tmp"
	if err := os.WriteFile(tmp, append(raw, '\n'), 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, f.path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}
