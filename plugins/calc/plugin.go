package calc

import "minilauncher/plugins"

type Plugin struct {
	copy func(text string) error
}

func New(copy func(text string) error) *Plugin {
	return &Plugin{copy: copy}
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

func (p *Plugin) Run(id, _ string) error {
	return p.copy(id)
}
