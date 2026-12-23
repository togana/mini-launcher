package convert

import (
	"errors"
	"strings"
	"unicode"

	"minilauncher/plugins"
)

const (
	maxInput   = 8 << 20
	maxPreview = 256 << 10
)

type Plugin struct {
	read       func(maxBytes int) (text string, tooLarge bool)
	write      func(text string) error
	converters []Converter
}

// New の read は、クリップボードの文字を返す。maxBytes バイトを超えるときは、読まずに tooLarge を返す。
func New(read func(maxBytes int) (text string, tooLarge bool), write func(text string) error) *Plugin {
	return &Plugin{read: read, write: write, converters: converters}
}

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

func (p *Plugin) Search(query string) []plugins.Item {
	found, typed := p.match(query)
	if len(found) == 0 {
		return nil
	}

	input, tooLarge := p.input(typed)
	prefix := "→ "
	if typed == "" {
		prefix = "クリップボード → "
	}

	items := make([]plugins.Item, len(found))
	for i, c := range found {
		items[i] = plugins.Item{ID: c.ID, Title: c.Name, Glyph: glyph, Data: typed}
		switch {
		case tooLarge:
			items[i].Subtitle = "大きすぎて変換できません（8 MB まで）"
		case input == "":
			items[i].Subtitle = "クリップボードに文字がありません"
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

func (p *Plugin) Run(id, typed string) error {
	var c *Converter
	for i := range p.converters {
		if p.converters[i].ID == id {
			c = &p.converters[i]
		}
	}
	if c == nil {
		return errors.New("その変換はありません。")
	}
	input, tooLarge := p.input(typed)
	if tooLarge {
		return errors.New("大きすぎて変換できません（8 MB まで）。")
	}
	if input == "" {
		return errors.New("クリップボードに変換できる文字がありません。")
	}
	output, err := c.Convert(input)
	if err != nil {
		return err
	}
	return p.write(output)
}

// input は、変換する文字を返す。名前のあとに打った文字があればそれを、なければクリップボードの文字を使う。
func (p *Plugin) input(typed string) (text string, tooLarge bool) {
	if typed == "" {
		return p.read(maxInput)
	}
	return typed, len(typed) > maxInput
}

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
	rest := strings.TrimLeftFunc(query, unicode.IsSpace)
	rest = rest[strings.IndexFunc(rest, unicode.IsSpace):]
	return found, strings.TrimSpace(rest)
}

var common = []string{"変換", "ヘンカン"}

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
