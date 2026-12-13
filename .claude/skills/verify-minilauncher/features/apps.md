# アプリ検索

ランチャーにアプリ名を打つと、`/Applications` などにあるアプリが絞り込まれます。↵ を押すと、そのアプリを起動して閉じます。よく起動するアプリほど上に並びます（起動回数は `usage.json` に保存されます）。

## Sub-features

- `apps-list`: 入力が空のときは、アプリが名前順に並ぶ（起動回数があれば、その順）。
- `apps-match`: 先頭一致、単語の頭、頭文字（`vsc` → Visual Studio Code）、飛び飛びの文字で絞り込む。弱い一致は後ろに回る。
- `apps-open`: ↵（または行のクリック）でアプリが起動し、`usage.json` の回数が増える。
- `apps-rank`: 起動したアプリが、次からは上に並ぶ。
- `apps-kana`: ひらがなで、カタカナや日本語の名前に当たる（docs/usage.md の「アプリ検索」）。下の Gotchas を見ること。

## How to get to it (user POV)

- ランチャーの検索欄にアプリ名を打ち、↵ を押す。
- アプリの行をクリックする。

## Driving it with verify.sh

Preconditions:

- `$V doctor` が `=> 操作してよい` を出している。
- `$V reset` 直後のランチャーのビューにいる。
- 起動に使うアプリ（ここでは Calculator）が、いま動いていない。`pgrep -x Calculator` が何も返さないこと。動いていたら、ユーザーが使っているかもしれないので、別の小さなアプリを選ぶ。

- **一覧を見る。** `$V ab snapshot` を実行する。`listbox "検索結果"` に、`option "1Password"` などのアプリの行が名前順に並んでいる。
- **絞り込む。** `$V ab fill '#query' 'calc'` と `$V ab wait 500` を実行する。先頭が `option "Calculator" [selected]` になり、`#hints` の `↵` のあとが「開く」になる。`$V shot apps-open-before` を実行する。
- **頭文字で絞り込む。** `$V ab fill '#query' 'vsc'` と `$V ab wait 500` を実行する。`Visual Studio Code` が上位に来る（そのアプリが入っている Mac の場合）。
- **起動する。** `$V ab fill '#query' 'calc'`、`$V ab wait 500`、`$V ab press Enter` を実行する。`sleep 2` のあと、`pgrep -x Calculator` が PID を返す。
- **画面の外を確かめる。** `$V evidence apps-open` を実行する。`apps-open.usage.json` に `/System/Applications/Calculator.app` の回数 1 が入っている。`$V shot apps-open-after` を実行する。
- **並び順が変わる。** `$V reset` を実行する。入力が空の一覧で、`Calculator` が先頭に来る。`$V shot apps-rank` を実行する。
- **片付け。** 起動した Calculator を、上で控えた PID で止める（`kill <PID>`）。プロセス名で止めない。

## Gotchas

- **アプリ名が英語で出る**（`Notes`、`Calculator`）。そのため `めも` や `けいさんき` は「一致するものはありません」になる。
  - 原因: 表示名に使う `displayNameAtPath` が、このプロセスの言語（`Bundle.main.preferredLocalizations` = `["en"]`）で名前を返すため。
  - 素のバイナリでも、`build/Info.plist` を入れた `.app` の形でも、`en` になることを確かめた（2026-12、ユーザーの言語は `ja-JP`）。
  - HOME を差し替えたことが原因ではない。
  - 出荷用の `.app` でも同じになっている可能性が高いが、ユーザーのインスタンスでは確かめていない。
  - `apps-kana` は、この状態では **失敗として報告する**。手順を緩めて合格にしない。
- 起動は本物の `/usr/bin/open` なので、ユーザーの画面にアプリが出る。起動したものは、自分で控えた PID だけを止める。
- 一覧はアプリの起動時に裏で作る。`launch` の直後は空のことがあるので、行が出るまで `wait` する。
- 検証用の HOME には `~/Applications` がないので、ユーザーの `~/Applications` にあるアプリは出ない。
- 弱い一致（飛び飛びの文字）のアプリは、計算・変換・ID の候補より後ろに回る。`uuid` で Visual Studio Code が出ても、UUID の行より下にあれば正しい。
