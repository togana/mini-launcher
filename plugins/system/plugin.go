package system

import (
	"errors"
	"strings"

	"minilauncher/plugins"
)

type Config struct {
	Sleep, Lock func() error
}

type command struct {
	ID, Name string
	Keywords []string
	Glyph    string
	run      func() error
}

type Plugin struct {
	commands []command
}

const (
	glyph      = "M12 3.5v8M17.3 7.2a7.5 7.5 0 1 1-10.6 0"
	glyphLock  = "M6.5 11h11a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.5v-6A1.5 1.5 0 0 1 6.5 11ZM8 11V8a4 4 0 0 1 8 0v3"
	glyphSleep = "M20 13.5A8 8 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5Z"
)

func New(cfg Config) *Plugin {
	return &Plugin{commands: []command{
		{ID: "lock", Name: "画面をロック", Keywords: []string{"lock", "ロック"}, Glyph: glyphLock, run: cfg.Lock},
		{ID: "sleep", Name: "スリープ", Keywords: []string{"sleep"}, Glyph: glyphSleep, run: cfg.Sleep},
	}}
}

func (p *Plugin) Info() plugins.Info {
	return plugins.Info{ID: "system", Name: "システム", Glyph: glyph, Action: "実行"}
}

var common = []string{"システム", "system"}

func (p *Plugin) Search(query string) []plugins.Item {
	words := strings.Fields(plugins.Fold(query))
	var items []plugins.Item
	for _, c := range p.commands {
		names := strings.Fields(plugins.Fold(c.Name))
		for _, k := range c.Keywords {
			names = append(names, plugins.Fold(k))
		}
		if plugins.Match(append(names, common...), words) {
			items = append(items, plugins.Item{ID: c.ID, Title: c.Name, Glyph: c.Glyph})
		}
	}
	return items
}

func (p *Plugin) Run(id, _ string) error {
	for _, c := range p.commands {
		if c.ID == id {
			return c.run()
		}
	}
	return errors.New("そのコマンドはありません。")
}
