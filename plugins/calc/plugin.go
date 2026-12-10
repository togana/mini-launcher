// Package calc は計算のプラグイン。
//
// ランチャーの検索欄に式を打つと、結果を一覧の先頭に出す。↵ で結果をコピーする。
// プラグインとしていちばん小さい形なので、新しいプラグインを書くときの見本にもなる。
//
//	plugin.go  ランチャーとの接続（このファイル）
//	eval.go    式の読み取りと計算
//	format.go  結果の書き方
package calc

import "minilauncher/plugins"

// Plugin は plugins.Plugin を実装する。
type Plugin struct {
	copy func(text string) error
}

// New は計算のプラグインを作る。copy は、文字をクリップボードに入れる関数。
func New(copy func(text string) error) *Plugin {
	return &Plugin{copy: copy}
}

// 「＝」の形のアイコン。
const glyph = "M6 9.5h12M6 14.5h12"

func (p *Plugin) Info() plugins.Info {
	return plugins.Info{
		ID:      "calc",
		Name:    "計算",
		Glyph:   glyph,
		Action:  "結果をコピー",
		Accepts: "計算式",
	}
}

// Search は、入力が式として計算できるときだけ、結果を1件返す。
func (p *Plugin) Search(query string) []plugins.Item {
	value, echo, ok := Eval(query)
	if !ok {
		return nil
	}
	display, plain := format(value)
	return []plugins.Item{{
		ID:       plain, // Run に渡る。コピーする文字そのものを入れておく
		Title:    display,
		Subtitle: echo,
		Glyph:    glyph,
	}}
}

// Run は結果（Search が ID に入れた文字）をクリップボードに入れる。
func (p *Plugin) Run(id string) error {
	return p.copy(id)
}
