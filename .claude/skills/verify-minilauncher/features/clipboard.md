# クリップボード履歴

MiniLauncher が動いている間にコピーされたテキストと画像を、専用のタブに新しい順で並べます。行を選ぶと右にプレビューが出ます。↵ でその内容をクリップボードに戻して閉じ、⌃X でその1件を消します。履歴は `clipboard/history.json` に保存され、終了しても残ります。

## Sub-features

- `clip-record`: ほかのアプリでコピーしたテキストが、0.5 秒ほどで履歴の先頭に入る。
- `clip-self`: 計算・変換・ID の ↵ でコピーしたものも、「MiniLauncher からコピー」として入る。
- `clip-preview`: 選んだ行の全文と、「<アプリ> からコピー、<いつ>」「N 文字」がプレビューに出る。
- `clip-restore`: ↵ で、選んだ1件をクリップボードに戻す。その1件は先頭に移る。
- `clip-delete`: ⌃X で、選んだ1件を履歴から消す。
- `clip-search`: 検索欄に打った文字で、履歴を絞り込む。
- `clip-dedupe`: 同じ内容をもう一度コピーしても件数は増えず、その1件が先頭に移る。

## How to get to it (user POV)

- グローバルショートカット ⇧⌘V（サーバー版では未確認）。
- ランチャーを開いて ⇥ を押す（⇧⇥ で逆順）。
- 画面右上の「クリップボード履歴」ボタンをクリックする。
- メニューバーのアイコン →「クリップボード履歴」（サーバー版では未確認）。

## Driving it with verify.sh

Preconditions:

- `$V doctor` が `=> 操作してよい` を出している。
- `$V reset` 直後のランチャーのビューにいる。
- `$V clip save` で、ユーザーのクリップボードを退避している。
- `$V history` が空、または自分が入れたものだけになっている。
- ↵・⌃X・絞り込みだけを確かめるなら、`pbcopy` の代わりに、起動前の `$V seed-history 3` で履歴を用意してもよい。こちらはユーザーの履歴に何も残さない。

- **ほかのアプリでコピーする。** `M=mlverify-$RANDOM; printf '%s' "$M" | pbcopy; sleep 1.5` を実行する。`$V history` の先頭が `"text": "<M の値>"` になっている。
- **⇥ で履歴に移る。** `$V ab press Tab` と `$V ab wait 600` を実行する。検索欄が `combobox "履歴を検索"` になり、先頭が `option "<M> たった今" [selected]` になる。`region "プレビュー"` に M の全文と「… からコピー、たった今」「N 文字」が出る。`$V shot clip-preview` を実行する。
- **ボタンで移る。** `$V reset` のあと、`$V ab click '#modes button[data-mode="clipboard"]'` を実行する。上と同じ画面になる。
- **絞り込む。** `$V ab fill '#query' "$M"` と `$V ab wait 600` を実行する。行が M の1件だけになる。
- **↵ で戻す。** 別のものをコピーしておく（`printf 'mlverify-other' | pbcopy; sleep 1.5`）。そのあと `$V reset`、`$V ab press Tab`、`$V ab press ArrowDown`（2行目の M を選ぶ。`$V ab snapshot` で `[selected]` が M の行にあることを見る）、`$V shot clip-restore-before`、`$V ab press Enter`、`sleep 1` を実行する。`pbpaste` が M を返す。`$V history` の先頭が M に戻っている（件数は増えない）。`$V evidence clip-restore` を実行する。
- **⌃X で消す。** `$V reset`、`$V ab press Tab`、`$V ab press Control+x`、`$V ab wait 500` を実行する。先頭の1件が一覧と `$V history` の両方から消える。`$V shot clip-delete-after` と `$V evidence clip-delete` を実行する。
- **片付け。** `$V clip restore` を実行する。

## Gotchas

- **クリップボードはユーザーと共有している。** 検証中にユーザーがコピーしたものも、検証用の履歴に入る。行の位置ではなく、自分の目印（`mlverify-…`）で見つける。逆に、自分が `pbcopy` したものは、ユーザーの MiniLauncher の履歴にも入る。目印には秘密や個人情報を使わない。
- ↵ で戻すと、その内容は本物のクリップボードに入るので、ユーザーの MiniLauncher の履歴にも1件入る（seed の値でも同じ）。
- 「<アプリ> からコピー」のアプリ名は、コピーした瞬間に最前面だったアプリ（多くは Claude やターミナル）で、`pbcopy` の名前ではない。値は固定で書かない。
- 起動前からクリップボードにあったものは記録されない。最初の1件は、起動したあとにコピーする。
- 画像の履歴（PNG とサムネイル、`/plugin/clipboard/image/<id>`）は `pbcopy` では入れられない。この道筋は未確認として扱う。
- macOS 15.4 以降の「ほかのアプリからペースト」の許可ダイアログは、署名された `.app` に対して出るもので、このサーバー版のバイナリでは確かめられない。
- メニューバーの「クリップボード履歴をすべて消去」は、サーバー版にはメニューバーがないので確かめられない。
