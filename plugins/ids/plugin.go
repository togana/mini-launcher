package ids

import (
	"crypto/rand"
	"errors"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"minilauncher/plugins"
)

const maxCount = 1000

var errCount = errors.New("一度に作れるのは 1〜" + plugins.Thousands(maxCount) + " 個です。")

type Plugin struct {
	copy       func(text string) error
	generators []Generator
	now        func() time.Time
	random     func(b []byte)

	mu   sync.Mutex
	made map[string]string
}

func New(copy func(text string) error, kinds ...Generator) *Plugin {
	if len(kinds) == 0 {
		kinds = generators
	}
	return &Plugin{
		copy:       copy,
		generators: kinds,
		now:        time.Now,
		random:     func(b []byte) { rand.Read(b) },
	}
}

const glyph = "M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"

func (p *Plugin) Info() plugins.Info {
	return plugins.Info{
		ID:      "ids",
		Name:    "ID の発行",
		Glyph:   glyph,
		Action:  "コピー",
		Accepts: "ID の種類",
	}
}

func (p *Plugin) Search(query string) []plugins.Item {
	found, count := p.match(query)
	if len(found) == 0 {
		return nil
	}
	items := make([]plugins.Item, len(found))
	made := make(map[string]string, len(found))
	for i, g := range found {
		items[i] = plugins.Item{ID: g.ID, Title: g.Name, Glyph: glyph}
		if count != 1 {
			items[i].ID += ":" + strconv.Itoa(count)
		}
		if count < 1 || count > maxCount {
			items[i].Subtitle = strings.TrimSuffix(errCount.Error(), "。")
			continue
		}
		if count > 1 {
			items[i].Title += " × " + plugins.Thousands(count)
		}
		list := p.generate(g, count)
		made[items[i].ID] = strings.Join(list, "\n")
		items[i].Subtitle = list[0]
		if count > 1 {
			items[i].Subtitle += "　ほか " + plugins.Thousands(count-1) + " 個"
		}
	}
	p.mu.Lock()
	p.made = made
	p.mu.Unlock()
	return items
}

func (p *Plugin) Run(id string) error {
	p.mu.Lock()
	text, ok := p.made[id]
	p.mu.Unlock()
	if !ok {
		name, number, counted := strings.Cut(id, ":")
		count := 1
		if counted {
			count = toCount(number)
		}
		i := slices.IndexFunc(p.generators, func(g Generator) bool { return g.ID == name })
		switch {
		case i < 0:
			return errors.New("その種類の ID はありません。")
		case count < 1 || count > maxCount:
			return errCount
		}
		text = strings.Join(p.generate(p.generators[i], count), "\n")
	}
	return p.copy(text)
}

var common = []string{"id"}

func (p *Plugin) match(query string) (found []Generator, count int) {
	words := strings.Fields(plugins.Fold(query))
	count = 1
	if last := len(words) - 1; last >= 1 && isNumber(words[last]) {
		count, words = toCount(words[last]), words[:last]
	}
	for _, g := range p.generators {
		names := append(strings.Fields(plugins.Fold(g.Name)), g.Keywords...)
		if plugins.Match(append(names, common...), words) {
			found = append(found, g)
		}
	}
	return found, count
}

func (p *Plugin) generate(g Generator, count int) []string {
	now := p.now()
	random := make([]byte, g.Random*count)
	p.random(random)
	list := make([]string, count)
	for i := range list {
		list[i] = g.New(now, random[i*g.Random:(i+1)*g.Random])
	}
	if g.Sorted {
		slices.Sort(list)
	}
	return list
}

func isNumber(word string) bool {
	return strings.Trim(word, "0123456789") == ""
}

func toCount(digits string) int {
	if n, err := strconv.Atoi(digits); err == nil && n <= maxCount {
		return n
	}
	return maxCount + 1
}
