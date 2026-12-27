---
name: verify-minilauncher
description: MiniLauncher（Go + Wails v3 の macOS 用ランチャー）を実際に起動して、ランチャー画面・クリップボード履歴・設定画面をユーザーと同じ操作（文字入力・↵・⇥・⌘,）で動かし、クリップボードや保存ファイルまで含めた証拠を取るスキル。プラグイン（計算・アプリ検索・変換・ID・履歴）や frontend/ を変えたあと、「実際のアプリで動くか」を確かめたいときに使う。
---

# MiniLauncher を動かして確かめる

MiniLauncher の画面は `frontend/`（Solid 2 + Panda CSS v2。`npm run build` した `frontend/dist` を埋め込む）で、Go 側（`internal/backend` とプラグイン）を Wails の呼び出しで使う。
このスキルでは、同じコードを Wails の **サーバー版**（`-tags production,server`）でビルドする。そうすると画面が `http://127.0.0.1:<port>/` で配られるので、それを `agent-browser`（ヘッドレスの Chromium）で操作する。
Go 側の処理（計算、アプリ一覧、クリップボードの読み書き、`history.json` や `settings.json` への保存）は本物のまま動く。

機能ごとの手順は [features/README.md](features/README.md) から辿る。

## なぜこの形か（先に読む）

- ユーザーはふだん使いの MiniLauncher（`build/MiniLauncher.app`）を常駐させていることが多い。
  - 通常版はユーザーごとに1つしか起動できない（Wails の単一起動ロック。`NSTemporaryDirectory()/io.github.togana.minilauncher.lock` と、同じ名前の分散通知）。
  - そのため、もう1つ起動しても **ユーザーのランチャーが開いて、こちらはすぐ終了する**。
  - サーバー版にはこのロックがないので、ユーザーのインスタンスと並べて動かせる。
- computer-use の `app_*` ツールは使えなかった。ビルドしたての常駐アプリ（Dock に出ない）は `request_access` のアプリ一覧に入らず、`@` で指定しても見つからなかった（2026-12 時点）。
- `osascript`（System Events）にはアクセシビリティの許可がない。この許可をこちらで足してはいけない。

### サーバー版では確かめられないこと（これらは手で確かめる）

次のどれかに触れる変更は、このスキルで「確認済み」と言わない。

- 本物のウィンドウ（NSPanel）の表示・非表示
- フォーカスを失ったら閉じる動き（`WindowLostFocus`）
- 表示位置
- グローバルショートカットの登録
  - サーバー版では `global shortcuts are not supported on this platform` と出て登録されない。
  - 設定画面でキーを記録しても、同じエラー文が出る。
- メニューバーのアイコンとメニュー（設定…、ログイン時に起動、履歴の全消去、終了）
- WKWebView 固有のキー入力
  - 日本語入力（IME）変換中の `isComposing` / `keyCode 229` の扱い。
  - 操作に使うのは Chromium なので、WebKit との差は拾えない。
- スクリーンショットの範囲選択（`screencapture -i`。本物の画面とマウスが要る）と「画面収録」の許可、注釈のウィンドウの大きさ・位置
- 単一起動（2回目の起動でランチャーが開く）
- `./build.sh` が作る `.app` のアドホック署名と、「ほかのアプリからペースト」の許可ダイアログ

## Launch

リポジトリのルートで実行する。補助スクリプトは `.claude/skills/verify-minilauncher/scripts/verify.sh`。以下では `V` と書く。

```bash
V=.claude/skills/verify-minilauncher/scripts/verify.sh
$V build     # ./build.sh（出荷用 .app が作れるかの確認）→ 検証用サーバー版を $RUN/bin に。毎回新しい RUN_ID
# $V seed-history 60   # 必要な手順だけ: 起動前に検証用の履歴へ目印つきの 60 件を入れる
$V launch    # HOME=$RUN/home、127.0.0.1:47821 で起動。準備ができるまで待つ
$V doctor    # 下記。=> 操作してよい が出るまで先へ進まない
$V open      # agent-browser でページを開き、ビューのボタン（#modes button）が出るまで待つ
eval "$($V env)"   # RUN / RUN_ID / VERIFY_URL / VERIFY_SESSION をシェルに取り込む
```

- **準備完了の判定（`launch`）:** 起動した PID が自分でポートを持ち、`GET /` が `<title>MiniLauncher</title>` を返すこと。
- **使える状態の判定（`open`）:** `#modes button` が出ること。これは画面が Go の `Views` を呼べた印。
- **ほかのデータを使う必要はない。** 空の HOME から起動して、データ置き場（`$RUN/home/Library/Application Support/MiniLauncher/`）はアプリが自分で作る。
- **`build/MiniLauncher.app` が起動中のとき**（メインのチェックアウトで、ユーザーがそれを常駐させている場合）:
  - `build` は `./build.sh` で上書きしないよう止まる。上書きすると、署名が変わって「ほかのアプリからペースト」の許可が外れることがある。
  - `SKIP_BUILD_SH=1 $V build` で、検証用ビルドだけを作れる（画面の `npm run build` はこちらでも行う）。その場合は、出荷用ビルドは確かめていないと報告する。
- **ポート `47821` がふさがっているとき:** `VERIFY_PORT=<別の番号> $V launch` で起動する。
- **ほかのセッションも同時に検証しているとき:** `$TMPDIR/minilauncher-verify/current` は全セッションで共有なので、相手の `build` で向き先が変わる。そのまま `$V launch` や `$V cleanup` を打つと、相手の実行を起動したり止めたりしてしまう（2026-12 に実際に起きた）。`build` が出した `RUN_ID` を `export RUN_ID=<id> VERIFY_PORT=<別の番号>` で固定してから、以降のコマンドを打つ。
- **実行ディレクトリ:** `${VERIFY_ROOT:-$TMPDIR/minilauncher-verify}/<RUN_ID>/`。`$TMPDIR/minilauncher-verify/current` が最新の実行を指す。前の実行を使うときは `RUN_ID=<id> $V …` で指定する。
- **止めるとき:** Cleanup の手順で止める。

## Doctor

```bash
$V doctor
```

読み取りだけで、次を確かめる。

- 実行ディレクトリがある。
- ビルドしたあとに、コードが変わっていない。
  - HEAD・未コミットの差分・追跡していないファイルの指紋を比べる。`.claude/` は除く。
  - `frontend/dist` は `go:embed` でバイナリに入るので、`frontend/src` などを直したら NG になる。cleanup して build し直す。
- 記録した PID が、この実行のバイナリで動いている。
- その PID の `HOME` が `$RUN/home` になっている。
- `127.0.0.1:<port>` を、その PID が LISTEN している（外部のインターフェースには開いていない）。
- `GET /` が MiniLauncher の画面を返す。
- `app.log` に panic や fatal がない。
- ユーザーの MiniLauncher（`…/Contents/MacOS/minilauncher`）が動いていれば、触らないものとして一覧に出す。

`=> 操作しない` と出たら操作に進まない。おかしいと思ったら、まず `doctor` を実行する。

## Drive

`$V ab <agent-browser のコマンド>` は、この実行専用のセッション（`mlverify-<RUN_ID>`）で `agent-browser` を呼ぶ。ほかの実行やユーザーのブラウザとは混ざらない。

画面のつかみどころは、`frontend/src/app/header.tsx`・`features/launcher/`・`features/settings/` にある次の要素。

| 対象 | セレクタ / 名前 |
| --- | --- |
| 検索欄 | `#query`（role combobox。名前はビューごとのプレースホルダ。ランチャーは「計算式、アプリ名、変換名、ID の種類を入力」） |
| 候補の一覧 | `#list`（role listbox「検索結果」）。各行は `#row-0` から始まる番号の id、role option、選択中は `aria-selected=true` |
| ビューの切り替え | `#modes button[data-mode="launcher"]` / `[data-mode="clipboard"]`（ボタン名「ランチャー」「クリップボード履歴」） |
| 設定ボタン | `#settings-button`（ボタン名「設定」） |
| キー案内 | `#hints`（contentinfo）。`↵` に続く文が、いま ↵ で起きること（「結果をコピー」「開く」「変換してコピー」「コピー」） |
| 候補がないとき | `#empty`（「「…」に一致するものはありません」） |
| プレビュー | `#preview`（region「プレビュー」。履歴のビューだけ） |
| 設定画面 | `#settings-list`（listbox「設定項目」）、`#settings-note`（status）、`#usage-amount`（「クリップボード履歴 N 件・… B」） |

基本の操作は次のとおり。座標やタブ順は使わない。

```bash
$V ab focus '#query'
$V ab keyboard type '1,200 * 1.1'   # 実際のキー入力（keydown/input が出る）。置き換えたいときは fill '#query' '...'
$V ab wait 500                       # 検索は非同期。結果の行が変わるまで少し待つ
$V ab snapshot                       # アクセシビリティツリー（行の名前・選択・キー案内）
$V ab get text '#hints'
$V ab press Enter                    # ↵（選択中の行を実行）
$V ab press Tab                      # ⇥（次のビュー）。Shift+Tab で逆順
$V ab press Meta+Comma               # ⌘,（設定画面 ⇄ 元のビュー）
$V ab press Escape                   # esc（入力があれば消す。空なら閉じる）
$V ab press Control+x                # ⌃X（履歴の1件を削除）
$V ab press ArrowDown                # ↓ / ↑ で行を選ぶ（⌃N / ⌃P も可）
$V reset                             # ページを開き直す（↵ や esc で「閉じた」あとは、次の操作の前にこれ）
```

↵ で何かをコピーしたり開いたりすると、画面は「閉じた」状態になって一覧が空になる。本物のアプリではここでウィンドウが隠れる。続けて操作するときは `$V reset` を挟む。

**設定画面では、アプリが受けないキーを `press` しない。** 設定画面のフォーカスは入力欄ではなく一覧（`#settings-list`）にある。この状態でアプリが処理しないキーを押すと、ヘッドレスの Chromium が同じ `keydown` を毎秒数千回出し続け、`snapshot` や `wait` が時間切れになり、やがてブラウザが立ち上げ直されて `about:blank` になる。

- 起きる例: `esc` で閉じたあとに `reset` を挟まず押したキー、行に効かないキー（設定の一覧で文字キーなど）。
- アプリの不具合ではない。アプリを使わない素のページでも、`tabindex` つきの `<ul>` や `<div>` にフォーカスして `press a` すると同じことが起きる（agent-browser 0.38.1、Chrome for Testing 153 で 2026-12 に確認）。入力欄にフォーカスがあるときは起きない。
- スナップショットが `(empty page)` になったり、`Resource temporarily unavailable` が出たりしたら、まずこれを疑う。手順のどこかで、狙っていない行や閉じた画面にキーを送っている。

## Evidence

証拠は `$RUN/evidence/` に置く。Cleanup しても残る。

```bash
$V clip save              # ↵ でコピーする機能を動かす前に、ユーザーのクリップボード（テキスト）を退避
$V shot <name>-before     # 操作の直前: <name>-before.png と <name>-before.aria.txt
$V ab press Enter
$V shot <name>-after      # 操作のあと
$V evidence <name>        # <name>.clipboard.txt（pbpaste）、<name>.history.txt（検証用の履歴）、
                          # <name>.settings.json / <name>.usage.json（あれば）、<name>.app.log
$V clip restore           # 検証で入れた値が残っていれば、ユーザーのクリップボードを戻す（cleanup でも同じ）
```

**証明の決まり:**

- **ユーザーと同じ道筋で操作する。** 検索欄に打って、↵・⇥・⌘, を押す。Wails の呼び出し（`wails.Call.ByName(...)`）を `eval` で直接呼ぶのは証明にならない。`eval` は様子を読むときだけに使う。
- **操作と、その結果の状態の両方を残す。** 操作の前（行とキー案内が見えている状態）と、後の両方を撮る。
- **画面の外の結果も確かめる。**
  - コピーする機能: `pbpaste` の中身と、検証用の `history.json` に `"app": "MiniLauncher"` の1件が増えたこと（`$V history`）。
  - 設定: `$RUN/home/Library/Application Support/MiniLauncher/settings.json` の値。
  - アプリの起動: そのアプリが実際に起動したことと、`usage.json` の回数。
- **モックは使わない。** クリップボードは本物の macOS のクリップボード（`NSPasteboard`）を使う。
- **報告に添えるもの:** 機能の ID（例: `calc-copy`）、使った入口（↵ か行のクリック）、証拠のパス。
- **確かめていないことを書く。** 上の「サーバー版では確かめられないこと」に当たる部分は、確認済みと書かずに「未確認」と書く。

## Cleanup

```bash
$V cleanup
```

- 止めるのは、この実行のブラウザのセッション（`agent-browser --session mlverify-<RUN_ID> close`）と、`$RUN/pid` に記録した PID だけ。
  - PID は、コマンドのパスがこの実行のバイナリと一致するときだけ止める。
  - プロセス名で止めること（`pkill minilauncher` など）は **絶対にしない**。ユーザーの MiniLauncher まで落ちる。
- 退避したクリップボードが残っていれば、`clip restore` と同じ決まりで戻す。
- `$RUN/home`（設定・履歴）と `$RUN/bin` を消す。`app.log` は `evidence/` に写してから消す。
- `$RUN/evidence/` は残す。cleanup の最後に一覧を表示するので、証拠が残っていることをそこで確かめる。
- 失敗した試行のあとにも必ず実行する。ポートとプロセスを残さないため。

## Helpers

`scripts/verify.sh`（実行可能）。サブコマンドの一覧は `$V` を引数なしで実行すると出る。

| サブコマンド | すること |
| --- | --- |
| `build` | `./build.sh`。そのあと、`go build -tags production,server` で `$RUN/bin/minilauncher` を作る |
| `seed-history <n>` | 起動前に、検証用の `history.json` へ `mlverify-seed-1`〜`n`（1 が最新）を入れる。ユーザーのクリップボードには触らない |
| `launch` | `HOME=$RUN/home WAILS_SERVER_HOST=127.0.0.1 WAILS_SERVER_PORT=<port>` で起動し、準備ができるまで待つ |
| `doctor` | 上記 |
| `open` / `reset` | ページを開く（ビューポート 720×440）/ 開き直す |
| `ab <args…>` | この実行のセッションで `agent-browser` を呼ぶ |
| `shot <name>` | スクリーンショットとアクセシビリティツリーを `evidence/` に保存 |
| `clip save` / `clip restore` | ユーザーのクリップボード（テキストだけ）の退避と復元。いまの中身が検証で入れた値のときだけ戻す（下の「全体で気をつけること」） |
| `history` | 検証用の `history.json` を1行1件（`kind` `text` `app` `time`）で出す |
| `evidence <name>` | クリップボード・履歴・設定・使用回数・ログを `evidence/` に写す |
| `cleanup` | 上記 |
| `env` | `eval "$($V env)"` で `RUN` `RUN_ID` `VERIFY_URL` `VERIFY_SESSION` を取り込む |

`scripts/parity.sh`（実行可能）は、変更の前後を比べる別のスクリプト。使い方は下の「動作が変わっていないことを比べる」。

## 動作が変わっていないことを比べる（リファクタリング）

`scripts/parity.sh` は、ランチャー・クリップボード履歴・設定画面を決まった順に操作して記録する。変更の前と後で記録を取り、比べる。

```bash
P=.claude/skills/verify-minilauncher/scripts/parity.sh
$P record "$TMPDIR/parity/before"    # 変更前のコミットで実行する
# ここでコードを変える
$P record "$TMPDIR/parity/after"
$P compare "$TMPDIR/parity/before" "$TMPDIR/parity/after"   # 一致すれば 0、差があれば差分を出して 1
```

- `record` は `build`（`./build.sh` を含む）から `cleanup` までを1回で行う。`seed-history 60` で履歴を用意する。
- `record` は `build` が出した `RUN_ID` をすぐ固定するので、記録の途中でほかのセッションが `build` しても混ざらない。ポートは既定の `47821` を使う。ふさがっていたら `VERIFY_PORT=<別の番号> $P record …` で指定する。
- 記録の中身は次のとおり。
  - 画面ごとのアクセシビリティツリー（`*.aria.txt`）、キー案内（`*.hints.txt`）、スクリーンショット（`*.png`）。
  - 操作のあとの状態（`*.state.txt`）。クリップボード、検証用の履歴の件数と先頭3件、`settings.json` の中身。
- 時刻の表示（「N 分前」）と agent-browser の `ref` は、比べる前にそろえる。同じコードを2回記録すると、テキストもスクリーンショットもバイト単位で一致する（2026-12 時点）。
- 新しい操作を足したら、変更前のコミットで記録を取り直す。古い記録とは手順が合わない。
- `compare` はスクリーンショットもバイト単位で比べるので、CSS の変更も拾う。

**記録の間はコピーしない。**

- 検証用インスタンスは本物のクリップボードを見ているので、記録の間にほかのアプリでコピーしたものも検証用の履歴に入る。
- そうなると件数や「消えます」の件数が変わり、`compare` に差が出る。
- `record` は最後に、`MiniLauncher` と `verify-seed` 以外から入った履歴を探す。見つかったら終了コード 3 で止まるので、コピーせずにやり直す。
- 終わったときは `cleanup` が `clip restore` と同じ決まりでクリップボードを戻す。記録の間にユーザーがコピーしたものは上書きしない。
- ↵ で `1320` と `mlverify-seed-5` をコピーするので、ユーザーの MiniLauncher の履歴にもこの2件が入る。

必要なもの: macOS、Go、Node.js 22 以降、Xcode Command Line Tools（`./build.sh` と同じ。Go と Node は `mise install` で入る）、`agent-browser`（`/opt/homebrew/bin/agent-browser`）、`python3`（`history` で使う）。

## 全体で気をつけること

- **クリップボードはユーザーと共有している。**
  - ↵ でコピーすると、ユーザーのクリップボードが上書きされる。`clip save` / `clip restore` でテキストは戻せるが、画像などテキスト以外は戻せない。
  - `clip restore` が戻すのは、いまのクリップボードが検証で入れた値のときだけ。検証で入れた値とは、`mlverify-` で始まる文字か、検証用の履歴に `"app": "MiniLauncher"` で残っている文字（↵ でコピーしたもの）。
  - それ以外が入っていれば、検証の間にユーザーがコピーしたものとみなして戻さない。古い値で上書きしないため。
  - そのため、自分で `pbcopy` する値は必ず `mlverify-` で始める。
  - **ユーザーの MiniLauncher も同じコピーを履歴に残す**（「MiniLauncher からコピー」）。報告のときに、その旨を伝える。
- **何十件もの `pbcopy` で履歴を作らない。** ユーザーの MiniLauncher は既定で 1,000 件までしか残さないので、ユーザーの本物の古い履歴が押し出されて消える。件数が要る手順は `seed-history` を使う。
- 逆に、検証中にユーザーがコピーしたものは、検証用の履歴にも入る。証拠を見るときは、自分が入れた値（`mlverify-` で始まる目印など）だけを見る。
- **ポートを開いている間は、同じ Mac のほかのプロセスからも Go の処理を呼べる**（127.0.0.1 だけ）。用が済んだらすぐ `cleanup` する。
- **色はブラウザの設定に従う。** ヘッドレスの Chromium は明るい配色で撮れる。ふだんの暗い見た目で撮りたいときは、`$V ab set media dark` を先に実行する。
- **アプリ名は英語で出る**（Notes、Calculator など）。詳しくは [features/apps.md](features/apps.md) の Gotchas。
