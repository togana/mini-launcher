package plugins

import (
	"context"
	"strings"
	"time"
)

type Plugin interface {
	Info() Info

	Search(query string) []Item

	// Run は ↵ で呼ばれる。data は、その行を返したときの Item.Data がそのまま戻ってくる。
	Run(id, data string) error
}

type Info struct {
	ID string

	Name string

	Glyph string

	Action string

	Accepts string

	Tab *Tab
}

type Tab struct {
	Placeholder string
	Empty       string

	Hotkey string
}

type Item struct {
	ID string `json:"id"`

	Title    string `json:"title"`
	Subtitle string `json:"subtitle,omitempty"`

	Icon  string `json:"icon,omitempty"`
	Thumb string `json:"thumb,omitempty"`
	Glyph string `json:"glyph,omitempty"`

	Time time.Time `json:"time,omitzero"`

	// Data は画面には出さず、↵ のときに Run へそのまま返す。
	// 行に出した値をコピーするなど、実行に検索時の結果が要るときに使う。ID は行を見分けるためだけに使う。
	Data string `json:"data,omitempty"`

	// Action は、この行で ↵ を押したときにすること。空なら Info.Action。
	Action string `json:"-"`

	Weak bool `json:"-"`
}

func URL(id, path string) string {
	return "/plugin/" + id + "/" + strings.TrimPrefix(path, "/")
}

type Previewer interface {
	Preview(id string) (Preview, error)
}

type Preview struct {
	Text  string `json:"text,omitempty"`
	Image string `json:"image,omitempty"`
	Left  string `json:"left,omitempty"`
	Right string `json:"right,omitempty"`
}

type Remover interface {
	Remove(id string) error
}

type Starter interface {
	Start(ctx context.Context, changed func())
}

type Configurable interface {
	Options() []Option

	SetOption(id string, value int, confirmed bool) (confirmPrompt string, err error)
}

type Option struct {
	ID      string   `json:"id"`
	Label   string   `json:"label"`
	Glyph   string   `json:"glyph,omitempty"`
	Value   int      `json:"value"`
	Default int      `json:"default"`
	Choices []Choice `json:"choices"`
	Note    string   `json:"note,omitempty"`
}

type Choice struct {
	Value int    `json:"value"`
	Label string `json:"label"`
}

// Triggerer は、ランチャーを開かずにグローバルショートカットで動かせる操作を持つ。
// 設定画面にショートカットの項目が、メニューバーのメニューに同じ名前の項目が増える。
type Triggerer interface {
	Trigger() Trigger
}

type Trigger struct {
	Label  string
	Hotkey string
	// Run はすぐに返すこと（ショートカットの通知を受けたスレッドから呼ばれる）。
	Run func()
}

// Clearer は、メニューバーのメニューに「<Name>をすべて消去」を出す。
type Clearer interface {
	Clear() error
}

type Summarizer interface {
	Summary() string
}
