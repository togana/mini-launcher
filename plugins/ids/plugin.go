// Package ids は、UUID や ULID などの ID を発行するプラグイン。
//
// ランチャーで ID の種類を打つと、新しく作った ID が候補に出る。↵ でそれをコピーする。
//
//	uuid      UUID v4 と v7 を1つずつ
//	ulid      ULID を1つ
//	id        発行できる全部の種類を1つずつ
//	uuid 5    5つまとめて（1行に1つ。時刻で始まる種類は、小さい順）
//
// 出す種類を絞りたいときは、main.go で ids.New(copy, ids.UUIDv4, ids.ULID) のように種類を並べる。
//
//	plugin.go      ランチャーとの接続（このファイル）
//	generators.go  ID の種類の一覧と作り方。種類を足すときはそちらに書く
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

// maxCount は、一度に作れる数。
const maxCount = 1000

var errCount = errors.New("一度に作れるのは 1〜" + plugins.Thousands(maxCount) + " 個です。")

// Plugin は plugins.Plugin を実装する。
type Plugin struct {
	copy       func(text string) error
	generators []Generator
	now        func() time.Time
	random     func(b []byte) // b を乱数で埋める

	mu   sync.Mutex
	made map[string]string // 最後の Search で出した候補（Item.ID → コピーする文字）
}

// New は ID 発行のプラグインを作る。copy は、文字をクリップボードに入れる関数。
//
// kinds を並べると、その種類だけを、その順で出す（例: ids.New(copy, ids.UUIDv4, ids.ULID)）。
// 何も並べなければ、最初から入っている全部の種類を出す。
func New(copy func(text string) error, kinds ...Generator) *Plugin {
	if len(kinds) == 0 {
		kinds = generators
	}
	return &Plugin{
		copy:       copy,
		generators: kinds,
		now:        time.Now,
		random:     func(b []byte) { rand.Read(b) }, // 暗号用の乱数。失敗しない（Go 1.24 以降）
	}
}

// ＃の形のアイコン。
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

// Search は、入力に合う種類の ID を新しく作って返す。行の補足に、作った ID を出す。
//
// 呼ばれるたびに作り直すが、Item.ID（種類と数）は変わらない。Run には、最後に出したものを渡す。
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

// Run は、一覧に出した ID をコピーする（2つ以上なら、1行に1つ）。id は Search が返した Item.ID。
func (p *Plugin) Run(id string) error {
	p.mu.Lock()
	text, ok := p.made[id]
	p.mu.Unlock()
	if !ok {
		// 一覧に出したものがもうない（そのあと別の入力で作り直した、など）ときは、ここで作る。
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

// common は、どの種類にも当たる検索語。「id」と打つと、全部の種類が出る。
var common = []string{"id"}

// match は、query に合う ID の種類と、作る数を返す。最後の語が数字なら、それが作る数になる
// （"uuid 5" は 5 個）。数が書かれていなければ 1 個。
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

// generate は、g の ID を count 個作る。時刻で始まる種類は、小さい順（＝作った順）に並べて返す。
func (p *Plugin) generate(g Generator, count int) []string {
	now := p.now()
	random := make([]byte, g.Random*count)
	p.random(random)
	list := make([]string, count)
	for i := range list {
		list[i] = g.New(now, random[i*g.Random:(i+1)*g.Random])
	}
	if g.Sorted {
		// 同じ時刻に作った分は、乱数の部分の大小で順番が決まる。作った順と並び順をそろえておく。
		slices.Sort(list)
	}
	return list
}

func isNumber(word string) bool {
	return strings.Trim(word, "0123456789") == ""
}

// toCount は数字の並びを数にする。大きすぎる数は「作れる数を超えている」とだけ分かればよいので、
// 桁あふれしない範囲で打ち切る。
func toCount(digits string) int {
	if n, err := strconv.Atoi(digits); err == nil && n <= maxCount {
		return n
	}
	return maxCount + 1
}
