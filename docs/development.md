# 開発

- [ビルドして動かす](#ビルドして動かす)
- [テストと開発サーバー](#テストと開発サーバー)
- [機能を足す・外す（プラグイン）](#機能を足す外すプラグイン)
- [ファイル構成](#ファイル構成)
- [依存の更新](#依存の更新)
- [リリース](#リリース)

## ビルドして動かす

必要なもの：macOS 12 以降、Go 1.26 以降、Node.js 22 以降、Xcode Command Line Tools（`xcode-select --install`）。[mise](https://mise.jdx.dev/) を使っているなら `mise install` で Go と Node が入ります。

```sh
./build.sh
open build/MiniLauncher.app
```

- `./build.sh` で作るのは手元用の「MiniLauncher Dev」です。リリース版とは別のアプリとして扱われ、自動アップデートはしません。設定と履歴の置き場所は同じなので、同時に動かせるのはどちらか1つです。
- ビルドし直すたびに許可（ペーストと画面収録）がリセットされるときは、自分用の証明書を作ってそれで署名します。
  1. 「キーチェーンアクセス」のメニューで、キーチェーンアクセス → 証明書アシスタント → 証明書を作成… を選ぶ。
  2. 名前を `MiniLauncher Dev`、固有名のタイプを「自己署名ルート」、証明書のタイプを「コード署名」にして作る。
  3. `CODESIGN_IDENTITY="MiniLauncher Dev" ./build.sh` でビルドする。
- うまく動かないときは `go run .` で起動すると、ターミナルにログが出ます。

## テストと開発サーバー

```sh
go test ./...                       # Go のテスト
(cd frontend && npm run typecheck)  # 画面の型チェック
(cd frontend && npm test)           # 画面のテスト
```

画面を直しながら確かめるときは、Vite の開発サーバーを使います。保存すると、そのまま画面に反映されます。

```sh
(cd frontend && npm ci && npm run dev)                     # 開発サーバー（127.0.0.1:9245）
FRONTEND_DEVSERVER_URL=http://127.0.0.1:9245 go run .     # 別のターミナルで
```

- 先に、常駐している MiniLauncher を終了してください。残っていると、`go run .` はそちらを開いて終わります。
- `go run .` の前に、一度 `(cd frontend && npm run build)` が要ります（画面を埋め込むため）。
- `go run .` で動かしている間は、許可がターミナルのアプリに対して求められることがあります。

## 機能を足す・外す（プラグイン）

機能は1つずつ Go のパッケージ（プラグイン）になっていて、`main.go` の一覧に並べたものだけが組み込まれます。並べた順が、ランチャーの候補の順です。

```go
host, err := backend.New([]plugins.Plugin{
	calc.New(history.CopyText),
	apps.New(apps.Config{ /* … */ }),
	convert.New(history.ReadText, history.CopyText),
	ids.New(history.CopyText),
	shots,   // スクリーンショット
	history, // クリップボード履歴
})
```

- **外す**：その行と `import` を消してビルドし直します。クリップボード履歴は、ほかのプラグインがコピーに使っているので、外すならその部分も直します。
- **足す**：`plugins/` の下にパッケージを作り、ここに1行足します。画面（`frontend/`）には手を入れなくて済みます。

### プラグインの形

次の3つのメソッドを持つ型です（`plugins/plugin.go` の `Plugin`）。

| メソッド | 役割 |
| --- | --- |
| `Info()` | ID、名前、`↵` ですること（キー案内に出る） |
| `Search(query)` | 入力を受けて候補を返す。合わなければ `nil` |
| `Run(id, data)` | 選ばれた候補を実行する。`Search` が返した `Item.ID` と `Item.Data` が渡る |

例：`now` と打つと現在の日時を出し、`↵` でコピーするプラグイン（`plugins/now/now.go`）。

```go
package now

import (
	"strconv"
	"time"

	"minilauncher/plugins"
)

type Plugin struct{ copy func(text string) error }

func New(copy func(text string) error) *Plugin { return &Plugin{copy: copy} }

func (p *Plugin) Info() plugins.Info {
	return plugins.Info{ID: "now", Name: "現在の日時", Action: "コピー"}
}

func (p *Plugin) Search(query string) []plugins.Item {
	if plugins.Fold(query) != "now" {
		return nil
	}
	t := time.Now()
	rfc3339, unix := t.Format(time.RFC3339), strconv.FormatInt(t.Unix(), 10)
	return []plugins.Item{
		{ID: "rfc3339", Title: rfc3339, Subtitle: "日時（RFC 3339）", Data: rfc3339},
		{ID: "unix", Title: unix, Subtitle: "UNIX 時間（秒）", Data: unix},
	}
}

func (p *Plugin) Run(id, data string) error { return p.copy(data) }
```

`main.go` に `import "minilauncher/plugins/now"` と `now.New(history.CopyText),` を足せば組み込まれます。

書くときの決まり：

- `Search` は1文字打つたびに呼ばれるので、すぐに返します。時間のかかる準備は `Starter`（下の表）で裏に回します。
- `Item.ID` は、同じ候補なら検索し直しても同じ値にします（選択中の行を見失わないため）。
- `Run` で使う値は `Item.Data` に入れます。「最後に検索した結果」をプラグインに覚えておく作りにはしません。
- `Run` が返したエラーは、そのまま画面の下端に出ます。読む人向けの文で書きます。
- ID は英小文字・数字・`-` だけ。`launcher` `settings` `shortcuts` は使えません。
- 入力の比較には `plugins.Fold`（大文字小文字・全角半角・ひらがなカタカナをそろえる）と `plugins.Match` が使えます。
- 当たり方の弱い候補には `Item.Weak` を付けると、後ろに回ります。
- panic してもアプリは落ちません（その候補が出なくなるだけです）。

いちばん小さい実物は `plugins/calc/plugin.go` です。

### 追加でできること

実装していれば使われます。詳しくは `plugins/plugin.go` にあります。

| 実装するもの | できること |
| --- | --- |
| `Info` の `Tab` | 専用のタブを持つ。`Hotkey` でそのタブを開くショートカットも付く |
| `plugins.Previewer` | 選択中の候補の中身を右側に出す |
| `plugins.Remover` | `⌃ X` で候補を消せる |
| `plugins.Starter` | 起動時に裏で動く処理を始める |
| `plugins.Configurable` | 設定画面に項目を出す |
| `plugins.Summarizer` | 設定画面の下端に一言出す |
| `plugins.Clearer` | メニューバーに「すべて消去」を出す |
| `plugins.Triggerer` | ランチャーを開かずにショートカットで動く操作を持つ |
| `http.Handler` | アイコンや画像を `/plugin/<ID>/…` で配る |

### 変換や ID の種類を足す

- 変換は `plugins/convert/converters.go` の表に1行足すだけで増えます。

  ```go
  {ID: "upper", Name: "大文字にする", Keywords: []string{"upper"}, Convert: func(s string) (string, error) { return strings.ToUpper(s), nil }},
  ```

- ID の種類は `plugins/ids/generators.go` の `generators` に足します。`New` の中では時刻や乱数を自分で取らず、渡されたものだけから作ります。
- 使う ID の種類だけに絞るなら、`main.go` で `ids.New(history.CopyText, ids.UUIDv4, ids.ULID)` のように並べます。

## ファイル構成

```
main.go              アプリの組み立て（プラグインの一覧、ウィンドウ、メニューバー）
service.go           ランチャーのウィンドウの出し入れ
editor.go            スクリーンショットの注釈のウィンドウ
config.go            既定値
version.go           バージョン（tagpr が書き換える）
update.go            自動アップデート（リリース版だけ）
assets/              更新の窓（Wails の窓を日本語にしたもの）と、更新の署名を確かめる公開鍵
plugins/             各機能（apps, calc, convert, ids, screenshot, clipboard）
internal/backend/    プラグインを束ねて、画面から呼ばれる処理にする
internal/hotkeys/    グローバルショートカット
internal/settings/   設定ファイル
internal/signedrelease/ 自動アップデートのリリースの署名を確かめる
internal/native/     macOS の API 呼び出し（Objective-C。ここだけ cgo）
frontend/            画面（Solid + Panda CSS + Vite。ビルドして Go に埋め込む）
build.sh             画面とバイナリをビルドして、package.sh を呼ぶ
package.sh           バイナリを .app にして署名する（RELEASE=1 でリリース用の zip も作る）
new-signing-cert.sh  リリース用の署名の証明書を作り直す
.github/             CI、リリース、Dependabot
```

画面は「タブ・行・プレビュー・設定項目」という共通の形だけを知っていて、どのプラグインが入っているかは知りません。

## 依存の更新

- Dependabot が週に1回、依存を上げる PR を作ります。check が通れば自動でマージされます。
- Go と npm の依存は1つの PR にまとまります（Go 側の Wails と画面の `@wailsio/runtime` は同じ版でないと動かないため）。
- **Wails が上がった PR だけは自動でマージしません。** `assets/update-window.html` と、Wails の `pkg/updater/assets/window.html` を見比べてからマージします。
- `mise.toml` の Go と Node は手で上げます（`mise latest go` で確かめて書き換える）。
- CI が使う mise も手で上げます。`check.yml` と `release.yml` の `version` と `sha256` を、同じ値に書き換えます。`sha256` は次で出ます（先頭の `sha256:` は除く）。check が通れば、値は合っています。

  ```sh
  gh api repos/jdx/mise/releases/tags/v2026.12.12 --jq '.assets[] | select(.name | endswith("-macos-arm64")) | .digest'
  ```

## リリース

`main` には直接 push できません。ブランチから PR を作り、check が通ったらマージします。

リリースは [tagpr](https://github.com/Songmu/tagpr) が出します。

1. `main` に変更が入ると、tagpr が「Release for v2026.1213.0」のような PR を作る。
2. その PR をマージすると、タグを打ち、macOS でビルドして署名し、Releases に公開する。
3. 使っている人のアプリは、次に起動したときか「アップデートを確認…」を押したときに、その版に更新される。

- バージョンは日付です（`年.月日.その日の何本目`。12 月 13 日の 2 本目なら `2026.1213.1`）。日付は、tagpr がリリースの PR を作り直した日（UTC）で、マージした日ではありません。`tagpr:minor` などのラベルは効きません。
- バージョンのどの桁も 0 で始めてはいけません（`2026.01.0` など）。Wails の自動アップデートは SemVer として比べるので、そうした版からも、そうした版へも更新されなくなります。`version_test.go` が check で止めます。
- 途中で失敗したら、Actions の「release」の「Run workflow」でタグを指定すると、ビルドと公開だけやり直せます。

### ビルドと署名の分け方

ビルドでは npm や Go の依存、mise など、外から取ってきたコードが動きます。それが署名鍵やリリースの書き込みトークンに届かないように、`release.yml` はジョブを分けています。

| ジョブ | すること | 持っているもの |
| --- | --- | --- |
| `target` | タグが `main` のコミットを指しているか確かめ、使うコミットを決める | 読み取りだけ |
| `build` | `BUILD_ONLY=1 ./build.sh` でバイナリだけを作る | 読み取りだけ |
| `release` | バイナリを受け取り、`package.sh` で `.app` にして署名し、公開する | 署名鍵、書き込みトークン |

- `release` のジョブと `package.sh` には、依存や mise を使う処理を足さないでください。
- 防げるのは、鍵の持ち出しと、別のものへの署名です。依存が乗っ取られると、アプリの中身（バイナリ）は変えられます。

### リリースのタグの保護

`v*` のタグには、リポジトリのルール（Settings → Rules → Rulesets）をかけています。

- `release tags (immutable)`: 打ったタグは、管理者でも動かしたり消したりできない。
- `release tags (creation)`: 新しいタグを打てるのは、tagpr の App だけ。

間違えたタグをどうしても消すときは、Settings でルールをいったん無効にし、終わったら戻します。

### 使っている secrets

| 名前 | 置き場所 | 中身 |
| --- | --- | --- |
| `TAGPR_APP_CLIENT_ID`（variables） | リポジトリ | tagpr を動かす自分用の GitHub App の Client ID |
| `TAGPR_APP_PRIVATE_KEY` | リポジトリ | その App の秘密鍵。App の設定画面で作り直せる |
| `MACOS_SIGNING_P12` | environment の `release` | 署名の証明書と秘密鍵（`.p12` を base64 にしたもの）。アプリと `checksums.txt` の両方の署名に使う |
| `MACOS_SIGNING_P12_PASSWORD` | environment の `release` | その `.p12` のパスワード |

environment の `release` を使えるのは、`main` で動く workflow だけです。ほかのブランチで workflow を書き換えても、署名鍵は読めません。

tagpr を GitHub Actions のトークンではなく App で動かしているのは、リリースの PR でも check が動くようにするためです。

### 署名

リリース版は、どの版も同じ自己署名の証明書（`MiniLauncher Release`、2046 年まで有効）で署名します。macOS は許可をアプリと証明書の組で覚えているので、証明書が同じならアップデートしても許可が残ります。

同じ鍵で、リリースの `checksums.txt` にも署名します（`checksums.txt.sig`）。アプリは、埋め込んだ公開鍵 `assets/update-key.pem` で署名を確かめ、`checksums.txt` の版と zip のハッシュが合うときだけ更新します。署名が公開鍵と合わないときは、`release.yml` が公開の前に止まります。

配ったアプリは、この鍵で署名したリリースしか受け付けません。リリースに使うのは secrets に入れた鍵なので、手元の控えがなくても続けられます。secrets ごとなくしたときは作り直せますが、そのとき使っている人は、全員が手で新しい版を入れ直すことになります。

鍵が漏れると、偽の更新に署名できてしまいます。控えの `.p12` とパスワードは、パスワードマネージャーだけに置きます。

前の鍵が残っているうちに取り替えるときは、2回に分けます。どちらの場合も、証明書が変わる版で全員の許可が1回外れます。

1. `assets/update-key.pem` を新しい公開鍵にし、`checksums.txt` の署名だけは前の鍵でする版を出す（いまの `release.yml` は同じ公開鍵で確かめるので、その版だけ、前の公開鍵で確かめるように直す）。
2. 全員がその版に上がってから、secrets を新しい証明書に替える。1 の版を飛ばした人は、手で入れ直す。

証明書は `./new-signing-cert.sh` で作ります。パスワードを決めて入力すると、次のことをします。

- 新しい証明書と鍵を作り、`release` の secrets に入れる。
- `assets/update-key.pem` を新しい公開鍵に置き換える（この変更は PR で `main` に入れる）。
- 控え用の `.p12` を `~/Downloads/MiniLauncher-signing.p12` に置く。パスワードと一緒にパスワードマネージャーに入れたら、このファイルは消す。
