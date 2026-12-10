# 文字の変換

ランチャーに変換の名前（`base64`、`url`、`html`、`unicode`、`csv` など）を打つと、変換の候補が出ます。↵ を押すと、いまクリップボードにある文字を変換し、結果をクリップボードに入れて閉じます。名前のあとに文字を続けた場合は、クリップボードの代わりにその文字を変換します。変換できない中身のときは、行に理由が出て、↵ を押しても閉じません。

## Sub-features

- `convert-inline`: `b64 hello` のように名前のあとに文字を続けると、その文字を変換する。行の右に結果の冒頭（`→ aGVsbG8=`）が出る。
- `convert-clipboard`: 名前だけを打つと、いまのクリップボードの中身を変換する。
- `convert-error`: 変換できない中身では、行に理由（例: 「Base64 として読めません」）が出る。↵ を押しても閉じず、クリップボードも書き換えず、選択もその行に残る。
- `convert-filter`: 名前の途中（`enc`、`エンコ`）や2語（`url enc`）で絞り込める。`変換` で全部が出る。
- `convert-csv`: CSV → TSV。引用符の中のカンマ・改行・`""` を正しく読む。
- `convert-url-whole`: URL エンコード / デコード（全体）。`uri https://example.com/検索?q=日本` で、`:` `/` `?` は残して日本語だけを `%XX` にする。デコードは `%2F` などの区切りと `+` を残して、ほかを戻す。

## How to get to it (user POV)

- ランチャーの検索欄に変換の名前を打ち、↵ を押す。
- 変換の行をクリックする。

## Driving it with verify.sh

Preconditions:

- `$V doctor` が `=> 操作してよい` を出している。
- `$V reset` 直後のランチャーのビューにいる。
- `$V clip save` で、ユーザーのクリップボードを退避している。

- **名前のあとの文字を変換する。** `$V ab fill '#query' 'b64 hello'` と `$V ab wait 600` を実行する。`$V ab snapshot` の先頭が `option "Base64 エンコード → aGVsbG8=" [selected]` になっている。`#hints` の `↵` のあとが「変換してコピー」になっている。`$V shot convert-inline-before` を実行する。
- **↵ でコピーする。** `$V ab press Enter` のあと `sleep 1`。`pbpaste` が `aGVsbG8=` を返す。`$V history` の先頭が `"text": "aGVsbG8="`、`"app": "MiniLauncher"` になっている。`$V evidence convert-inline` を実行する。
- **クリップボードの中身を変換する。** `$V reset` のあと、`printf 'mlverify-a b&c' | pbcopy` と `sleep 1` を実行する。続けて `$V ab fill '#query' 'url enc'` と `$V ab wait 600` を実行する。先頭が `option "URL エンコード クリップボード → mlverify-a%20b%26c" [selected]` になっている（変換の元がクリップボードのときは「クリップボード」と出る）。`$V ab press Enter` のあと、`pbpaste` が `mlverify-a%20b%26c` を返す。`$V shot convert-clipboard-after` と `$V evidence convert-clipboard` を実行する。
- **変換できない中身。** `$V reset` のあと、`$V ab fill '#query' 'b64 hello'`、`$V ab wait 600`、`$V ab press ArrowDown` を実行する。選択中の行が `option "Base64 デコード Base64 として読めません"` になる。`B=$(pbpaste)`、`$V ab press Enter`、`sleep 1` を実行する。`[ "$(pbpaste)" = "$B" ]` が成り立ち（クリップボードは変わらない）、`#query` の値も `b64 hello` のまま残っている（`$V ab get value '#query'`）。`#hints` が「Base64 として読めません。」に変わる。選択はデコードの行に残っている（`$V ab snapshot` で `[selected]` がデコードの行にある）。もう一度 ↵ を押しても、エンコードの結果はコピーされない。`$V shot convert-error` を実行する。
- **URL 全体をエンコードする。** `$V reset` のあと、`$V ab fill '#query' 'uri https://example.com/検索?q=日本 語'` と `$V ab wait 600` を実行する。候補はエンコードとデコードの2行で、先頭が `option "URL エンコード（全体） → https://example.com/%E6%A4%9C%E7%B4%A2?q=%E6%97%A5%E6%9C%AC%20%E8%AA%9E" [selected]` になっている。`$V ab press Enter` のあと `sleep 1`。`pbpaste` が同じ文字列を返す。`$V shot convert-url-whole` と `$V evidence convert-url-whole` を実行する。
- **URL 全体をデコードする。** `$V reset` のあと、`$V ab fill '#query' 'uri https://example.com/%E6%97%A5?q=a+b%2Fc'`、`$V ab wait 600`、`$V ab press ArrowDown` を実行する。選択中の行が `option "URL デコード（全体） → https://example.com/日?q=a+b%2Fc" [selected]` になっている（`+` と `%2F` は残る）。`$V ab press Enter` のあと `sleep 1`。`pbpaste` が同じ文字列を返す。`$V shot convert-url-decode-whole` を実行する。
- **片付け。** `$V clip restore` を実行する。

## Gotchas

- `convert-clipboard` は、検証のために `pbcopy` でクリップボードを書き換える。前後で必ず `clip save` / `clip restore` を実行する。ユーザーの MiniLauncher の履歴にも、入れた文字が残る。
- `b64 デコード %%%` のように書いても、「デコード」は名前での絞り込みにならず、`デコード %%%` がエンコードの対象として扱われる。エラーを出すときは、デコードの行を ↓ で選ぶ。
- `url encode` のように、続きの語も変換の名前に当たる場合は、絞り込みとして扱われて変換の対象にならない。変換したい文字は、変換の名前と重ならないものにする。
- 名前の途中で絞り込めるのは、英数字なら3文字以上、かなは2文字以上から。`b6` では出ない。
- 行の右に出る結果の冒頭は、256 KB を超える中身では省かれる（変換自体はできる）。8 MB を超える中身は変換しない。
- パスワードマネージャーなどが「履歴に残さないで」という印を付けたコピーは、変換にも使われない。`pbcopy` ではこの印を付けられないので、この道筋はこのハーネスでは確かめられない。
