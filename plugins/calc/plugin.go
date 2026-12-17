package calc

import (
	"time"

	"minilauncher/plugins"
)

type Plugin struct {
	copy func(text string) error
	now  func() time.Time
}

func New(copy func(text string) error) *Plugin {
	return &Plugin{copy: copy, now: time.Now}
}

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

func (p *Plugin) Search(query string) []plugins.Item {
	value, echo, ok := Eval(query)
	if !ok {
		if item, ok := p.unix(query); ok {
			return []plugins.Item{item}
		}
		return nil
	}
	display, plain := format(value)
	return []plugins.Item{{
		ID:       plain,
		Title:    display,
		Subtitle: echo,
		Glyph:    glyph,
	}}
}

// Run は Data があればそれを、なければ ID（計算の答え）をコピーする。
func (p *Plugin) Run(id, data string) error {
	if data != "" {
		return p.copy(data)
	}
	return p.copy(id)
}
