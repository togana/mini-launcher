// Package plugins は、MiniLauncher に機能を足すための決まりごと。
//
// 機能1つ（アプリ検索、クリップボード履歴、計算…）が、1つのプラグインになる。
// プラグインは次の3つのメソッドを持つ型で、main.go の一覧に並べると組み込まれる。
//
//	Info()    名前などの自己紹介
//	Search()  検索欄の入力を受けて、候補を返す
//	Run()     候補が選ばれたときに実行する
//
// いちばん小さな例は plugins/calc（計算）。必要なら、このファイルの後半にある
// 追加のインターフェース（Previewer, Remover, Starter, Configurable, Summarizer）や
// http.Handler も実装できる。どれも「実装していれば使われる」だけで、登録の手続きはない。
package plugins

import (
	"context"
	"strings"
	"time"
)

// Plugin は、すべてのプラグインが実装するインターフェース。
type Plugin interface {
	// Info は名前などを返す。起動時に1回だけ読まれるので、毎回同じ値を返すこと。
	Info() Info

	// Search は検索欄の入力 query に合う候補を、出したい順に返す。
	// 1文字打つたびに呼ばれるので、速く返すこと。合うものがなければ nil でよい。
	// query が空のときは「何も打っていないときに出しておく候補」を返す。
	Search(query string) []Item

	// Run は候補が ↵（またはクリック）で選ばれたときに呼ばれる。id は Search が返した Item.ID。
	// 成功するとウィンドウは閉じる。エラーを返すと閉じずに、その文面を画面に出す。
	Run(id string) error
}

// Info はプラグインの自己紹介。
type Info struct {
	// ID は英小文字で始まる短い名前（例: "calc"）。設定ファイルや URL に使うので、
	// ほかのプラグインと重ならないこと。あとから変えると、保存済みの設定を見失う。
	ID string

	// Name は画面に出す名前（例: "計算"）。
	Name string

	// Glyph はアイコン（省略可）。24×24 の枠に太さ 2 の線で描く図を、SVG の path の書き方で書く。
	// 例: "M6 9.5h12M6 14.5h12"（＝の形）
	Glyph string

	// Action は ↵ を押したときにすること（例: "開く"、"コピー"）。下端のキー案内に出る。
	Action string

	// Accepts は、ランチャーの検索欄に何を入力すると候補が出るか（例: "計算式"）。
	// 入力欄の案内文（「アプリ名、計算式を入力」）に使う。Tab を持つプラグインでは使わない。
	Accepts string

	// Tab を設定すると、ランチャーの検索結果に混ざる代わりに、専用のタブを持つ。
	// 候補が多く、それだけを眺めたい機能（クリップボード履歴など）向け。
	Tab *Tab
}

// Tab は専用のタブの設定。
type Tab struct {
	Placeholder string // 検索欄に出す案内文（例: "履歴を検索"）
	Empty       string // 候補が1つもないときに出す文

	// Hotkey は、このタブを直接開く既定のグローバルショートカット（例: "Ctrl+Option+V"）。
	// 設定画面で変えられる。空ならショートカットなし（Tab キーやクリックで切り替える）。
	Hotkey string
}

// Item は一覧に出す候補1つ。
type Item struct {
	// ID は候補を見分ける値。Run・Preview・Remove に渡される。
	// 同じ候補には、検索し直しても同じ値を付けること（画面が一覧を読み込み直したときに、
	// 選択中の行を見失わないようにするため）。
	ID string `json:"id"`

	Title    string `json:"title"`              // 1行で出す名前
	Subtitle string `json:"subtitle,omitempty"` // 名前の右に薄く出す補足

	// 行の左端に出す絵。Icon はアイコン画像の URL、Thumb は写真などの縮小画像の URL
	// （角を丸めた枠に収める）、Glyph は Info.Glyph と同じ書き方の線画。
	// どれも省略でき、複数あれば Icon、Thumb、Glyph の順で使う。
	// 画像は、プラグインが http.Handler を実装して URL 関数の URL で配る。
	Icon  string `json:"icon,omitempty"`
	Thumb string `json:"thumb,omitempty"`
	Glyph string `json:"glyph,omitempty"`

	// Time を入れると、行の右端に「3分前」のように出る（省略可）。
	Time time.Time `json:"time,omitzero"`

	// Weak は、入力への当たり方が弱い候補に付ける印（文字が飛び飛びに含まれるだけ、など）。
	// ランチャーでは、印のない候補を先に、印のある候補をそのあとに並べる。「uuid」と打ったときに、
	// たまたま u・u・i・d を含むだけのアプリが、UUID の候補より上に来ないようにするため。
	Weak bool `json:"-"`
}

// URL は、プラグイン id が http.Handler として配るファイルの URL を返す。
// 例: URL("apps", "icon?path=...") → "/plugin/apps/icon?path=..."
func URL(id, path string) string {
	return "/plugin/" + id + "/" + strings.TrimPrefix(path, "/")
}

// ---- 追加のインターフェース（必要なものだけ実装する） ----

// Previewer を実装すると、タブの右側に、選択中の候補の中身を出せる
// （Tab を持つプラグインだけ）。
type Previewer interface {
	Preview(id string) (Preview, error)
}

// Preview はプレビュー欄に出す内容。Text か Image のどちらかを入れる。
type Preview struct {
	Text  string `json:"text,omitempty"`  // 文章（等幅で、改行もそのまま出す）
	Image string `json:"image,omitempty"` // 画像の URL
	Left  string `json:"left,omitempty"`  // 下端の左に出す補足（例: "Safari からコピー"）
	Right string `json:"right,omitempty"` // 下端の右に出す補足（例: "1,234 文字"）
}

// Remover を実装すると、⌃X で候補を消せるようになる（Tab を持つプラグインだけ）。
type Remover interface {
	Remove(id string) error
}

// Starter を実装すると、アプリの起動時に Start が呼ばれる。
// 裏で動かし続ける処理（クリップボードの監視など）はここで始める。Start 自体はすぐに戻ること。
//
// ctx はアプリの終了時に取り消される。changed は「候補が変わったので、表示中なら
// 読み込み直してほしい」と画面に伝える関数で、どの goroutine から呼んでもよい。
type Starter interface {
	Start(ctx context.Context, changed func())
}

// Configurable を実装すると、設定画面に「いくつかの値から選ぶ」項目を出せる。
// 値の保存はプラグインの仕事（設定ファイルは internal/settings で読み書きできる）。
type Configurable interface {
	// Options は設定項目を、いまの値つきで返す。
	Options() []Option

	// SetOption は項目 id の値を value に変える。
	//
	// 変えると失われるものがある場合は、confirmed が false なら何も変えずに、
	// 確認のための文（例: "50 件にすると、古い 12 件が消えます。"）を warning に返す。
	// 画面がそれを見せて確認を取り、confirmed を true にして呼び直す。
	// 変更できたときは warning を空にして返す。
	SetOption(id string, value int, confirmed bool) (warning string, err error)
}

// Option は設定項目1つ。
type Option struct {
	ID      string   `json:"id"`              // プラグインの中で項目を見分ける名前
	Label   string   `json:"label"`           // 画面に出す名前（例: "履歴に残す件数"）
	Glyph   string   `json:"glyph,omitempty"` // アイコン（Info.Glyph と同じ書き方。省略可）
	Value   int      `json:"value"`           // いまの値
	Default int      `json:"default"`         // 既定値（⌫ でこの値に戻る）
	Choices []Choice `json:"choices"`         // 選べる値。← → で動く順に並べ、Value と Default を必ず含める
	Note    string   `json:"note,omitempty"`  // いまの値についての説明（省略可）
}

// Choice は選べる値1つ。
type Choice struct {
	Value int    `json:"value"`
	Label string `json:"label"` // 画面に出す書き方（例: "200 件"）
}

// Summarizer を実装すると、設定画面の下端に一言を出せる
// （例: "クリップボード履歴 137 件・241 KB"）。出すものがなければ空文字を返す。
type Summarizer interface {
	Summary() string
}
