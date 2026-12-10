// Package convert は、文字を変換するプラグイン（エンコード・デコード、CSV → TSV など）。
//
// ランチャーで「base64」「csv」のように変換の名前を打つと候補が出て、↵ で
// クリップボードの中身を変換し、結果をクリップボードに戻す。
// 「b64 hello」のように名前のあとに文字を続けると、クリップボードの代わりにその文字を変換する。
//
//	plugin.go      ランチャーとの接続（このファイル）
//	converters.go  変換の一覧。変換を足すときはそちらに書く
package convert

import (
	"errors"
	"strings"
	"unicode"

	"minilauncher/plugins"
)

const (
	maxInput   = 8 << 20   // これより大きい入力は変換しない
	maxPreview = 256 << 10 // これより大きい入力は、一覧を出す段階では変換しない（結果の冒頭を出さない）
)

// Plugin は plugins.Plugin を実装する。
type Plugin struct {
	read       func() (text string, ok bool)
	write      func(text string) error
	converters []Converter
}

// New は変換のプラグインを作る。
//
// read はクリップボードの文字を返す関数（文字がない・読んではいけない内容のときは ok が false）、
// write は文字をクリップボードに入れる関数。
func New(read func() (text string, ok bool), write func(text string) error) *Plugin {
	return &Plugin{read: read, write: write, converters: converters}
}

// 左右の矢印（⇄）の形のアイコン。
const glyph = "M4 8.5h15M15.5 5 19 8.5 15.5 12M20 15.5H5M8.5 12 5 15.5 8.5 19"

func (p *Plugin) Info() plugins.Info {
	return plugins.Info{
		ID:      "convert",
		Name:    "変換",
		Glyph:   glyph,
		Action:  "変換してコピー",
		Accepts: "変換名",
	}
}

// Search は、入力に合う変換を返す。行の補足には、変換した結果の冒頭を出す。
func (p *Plugin) Search(query string) []plugins.Item {
	found, typed := p.match(query)
	if len(found) == 0 {
		return nil
	}

	// 変換する文字: 名前のあとに続けて打たれていればそれ、なければクリップボード。
	input, hasInput, prefix := typed, true, "→ "
	if typed == "" {
		input, hasInput = p.read()
		prefix = "クリップボード → "
	}

	items := make([]plugins.Item, len(found))
	for i, c := range found {
		items[i] = plugins.Item{ID: c.ID, Title: c.Name, Glyph: glyph}
		if typed != "" {
			items[i].ID += "\n" + typed // Run に、どの文字を変換するかを伝える
		}
		switch {
		case !hasInput:
			items[i].Subtitle = "クリップボードに文字がありません"
		case len(input) > maxInput:
			items[i].Subtitle = "大きすぎて変換できません（" + plugins.FileSize(int64(len(input))) + "）"
		case len(input) > maxPreview:
			items[i].Subtitle = "クリップボードの " + plugins.FileSize(int64(len(input))) + " を変換します"
		default:
			output, err := c.Convert(input)
			switch {
			case err != nil:
				items[i].Subtitle = strings.TrimSuffix(err.Error(), "。")
			case c.Summary != nil:
				items[i].Subtitle = prefix + c.Summary(output)
			default:
				items[i].Subtitle = prefix + plugins.OneLine(output, 200)
			}
		}
	}
	return items
}

// Run は変換して、結果をクリップボードに入れる。id は Search が返した Item.ID。
func (p *Plugin) Run(id string) error {
	id, input, typed := strings.Cut(id, "\n")
	var c *Converter
	for i := range p.converters {
		if p.converters[i].ID == id {
			c = &p.converters[i]
		}
	}
	if c == nil {
		return errors.New("その変換はありません。")
	}
	if !typed {
		var ok bool
		if input, ok = p.read(); !ok {
			return errors.New("クリップボードに変換できる文字がありません。")
		}
	}
	if len(input) > maxInput {
		return errors.New("大きすぎて変換できません（8 MB まで）。")
	}
	output, err := c.Convert(input)
	if err != nil {
		return err
	}
	return p.write(output)
}

// match は query に合う変換を返す。
//
// query のすべての語が1つの変換の名前・キーワードに（前方一致で）当たれば、その変換を返す
// （例: "base64"、"url encode"）。そうでなければ、最初の語だけで変換を探し、残りを
// 「変換する文字」（typed）として返す（例: "b64 hello world" → typed は "hello world"）。
func (p *Plugin) match(query string) (found []Converter, typed string) {
	words := strings.Fields(plugins.Fold(query))
	if len(words) == 0 {
		return nil, ""
	}
	if found = p.matching(words); len(found) > 0 || len(words) == 1 {
		return found, ""
	}
	if found = p.matching(words[:1]); len(found) == 0 {
		return nil, ""
	}
	// 最初の語のあとを、打たれたとおり（大文字や途中の空白もそのまま）取り出す。
	rest := strings.TrimLeftFunc(query, unicode.IsSpace)
	rest = rest[strings.IndexFunc(rest, unicode.IsSpace):]
	return found, strings.TrimSpace(rest)
}

// common は、どの変換にも当たる検索語。「変換」と打つと、全部の変換が出る。
// 「ヘンカン」は、かな漢字変換をする前の「へんかん」でも出るようにするためのもの。
var common = []string{"変換", "ヘンカン"}

// matching は、words のすべてが当たる変換を返す。
func (p *Plugin) matching(words []string) []Converter {
	var found []Converter
	for _, c := range p.converters {
		names := append(strings.FieldsFunc(plugins.Fold(c.Name), isSeparator), c.Keywords...)
		if plugins.Match(append(names, common...), words) {
			found = append(found, c)
		}
	}
	return found
}

func isSeparator(r rune) bool { return unicode.IsSpace(r) || r == '→' }
