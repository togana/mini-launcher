# スクリーンショットの注釈

`⇧⌘S`（またはランチャーで `スクショ` → ↵）で範囲を選んで撮ると、注釈を入れる画面が別のウィンドウに出ます。矢印・囲い・テキストを入れて ↵ を押すと、注釈を焼き込んだ画像がクリップボードに入り、画面が閉じます。クリップボードにすでにある画像にも、ランチャーの「クリップボードの画像に注釈を入れる」から同じ画面で注釈を入れられます。

## Sub-features

- `shot-rows`: ランチャーで `スクショ` と打つと「スクリーンショットを撮る」が出る。クリップボードに画像があれば「クリップボードの画像に注釈を入れる」も出る。
- `shot-open`: 「クリップボードの画像に注釈を入れる」を ↵ で実行すると、注釈の画面にその画像が等倍（144 dpi の画像は半分の大きさ）で出る。
- `shot-draw`: ドラッグで矢印（A）と囲い（R）、クリックして打つとテキスト（T）が入る。色は 1〜6、太さは上の帯の丸。
- `shot-move`: 置いた図形の上でドラッグすると、その図形が動く（どの道具でも。囲いは枠の線だけをつかめる）。途中の esc で元に戻る。
- `shot-undo`: ⌘Z・⌫ で取り消し、⇧⌘Z でやり直し。テキストの入力中の esc は、その入力だけをやめる。
- `shot-copy`: ↵（または ⌘C、「コピー」ボタン）で、元の解像度の画像に注釈を焼き込んでクリップボードに入れ、画面を空にして閉じる。
- `shot-capture`: 範囲を選んで撮る（未確認。サーバー版では動かせない）。

## How to get to it (user POV)

- `⇧⌘S` を押す（グローバルショートカット。サーバー版では未確認）。
- メニューバーのアイコン →「スクリーンショットを撮る」（サーバー版では未確認）。
- ランチャーで `スクショ` `screenshot` `キャプチャ` と打ち、「スクリーンショットを撮る」で ↵（サーバー版では範囲選択が本物の画面に出るので、押さない）。
- ランチャーで `スクショ` か `注釈` と打ち、「クリップボードの画像に注釈を入れる」で ↵。
- 注釈の画面は、本物のアプリでは別のウィンドウ（`/?window=editor`）。サーバー版では、同じ URL をブラウザで開く。

## Driving it with verify.sh

Preconditions:

- `$V doctor` が `=> 操作してよい` を出している。`RUN_ID` と `VERIFY_PORT` を `export` で固定している（SKILL.md の「ほかのセッションも同時に検証しているとき」）。
- `$V clip save` で、ユーザーのクリップボードを退避している（画像は退避できない）。
- 目印になる PNG を用意して、クリップボードに入れている。144 dpi（pHYs が 5669）の 1280×800 にすると、640×400 で出る。入れ方: `osascript -e 'set the clipboard to (read (POSIX file "<絶対パス>") as «class PNGf»)'`。

- **候補を出す。** `$V ab fill '#query' 'スクショ'`、`$V ab wait 500`。`$V ab snapshot` で、`option "スクリーンショットを撮る …"` と `option "クリップボードの画像に注釈を入れる"` の2行を見る。
- **2行目を選ぶ。** `$V ab press ArrowDown`。`$V ab get text '#hints'` で、`↵` のあとが「注釈を入れる」であることを見る。`$V shot shot-open-before`。
- **↵ で開く。** `$V ab press Enter`、`$V ab wait 800`。`curl -s -o /dev/null -w '%{http_code}' $VERIFY_URL/plugin/screenshot/image/1` が `200`（2回目以降は番号が進む）。
- **注釈の画面を開く。** `$V ab set viewport 672 510`（1280×800・144 dpi のときに本物のアプリが作るウィンドウの大きさ）、`$V ab open "${VERIFY_URL}?window=editor"`、`$V ab wait 1000`。`$V ab snapshot` に、`group "道具"`（矢印・囲い・テキスト）と `image "スクリーンショット"` がある。`#frame` の大きさが 640×400 になっている（`$V ab eval 'JSON.stringify(document.querySelector("#frame").getBoundingClientRect())'`）。
- **矢印を入れる。** `$V ab mouse move 500 330`、`mouse down`、`mouse move 440 270`、`mouse move 385 215`、`mouse up`。
- **囲いを入れる。** `$V ab press r`、`$V ab press 4`（青）のあと、同じ要領で 104,152 から 380,206 へドラッグする。
- **テキストを入れる。** `$V ab press t`、`$V ab press 1`、`$V ab mouse move 420 350`、`mouse down`、`mouse up`、`$V ab keyboard type 'ここを直す'`。`#hints` が「↵ 確定 ⇧↵ 改行 esc 入力をやめる」になる。`$V ab press Enter` で確定すると「↵ コピーして閉じる ⌘Z 取り消す esc 閉じる」に戻る。`$V shot shot-draw` で、3つが画像に載っていることを目で見る。
- **図形を動かす。** `$V ab mouse move 442 272`（矢印の上）で `#canvas` の `cursor` が `move`、`#hints` に「ドラッグ 動かす」が出る。そのまま `mouse down`、`mouse move 472 252`、`mouse move 502 232`、`mouse up` で矢印が画像の 120,-80 ピクセル（画面の 60,-40）動く。囲いは枠の線（104,180）をつかむ。囲いの中（240,180）では `cursor` が `crosshair` のままで、押すと新しく描きはじめる。押しただけ（動かさない）では取り消しの履歴は増えない。動かしている途中で `$V ab press Escape` を押すと元の場所に戻り、画面は閉じない。画像の外まで引っぱっても、図形は端に残る。
- **取り消しとやり直し。** `$V ab press Meta+z` で `#redo` が押せるようになる（`disabled` が外れる）。`$V ab press Meta+Shift+z` で戻る。
- **↵ でコピーする。** `$V shot shot-copy-before`、`$V ab press Enter`、`$V ab wait 800`。
- **画面の外を確かめる。** `osascript -e 'clipboard info'` の先頭が `«class PNGf»` で、大きさが入れたときと変わっている。クリップボードの PNG をファイルに書き出して（`osascript` の `write (the clipboard as «class PNGf»)`）、1280×800 で注釈が入っていることを目で見る。`$V history` の先頭が `{"kind": "image", "app": "MiniLauncher", …}`。`#frame` が `display: none`、`/plugin/screenshot/image/1` が `404` になっている。`$V shot shot-copy-after` と `$V evidence shot-copy`。
- **片付け。** `$V clip restore` を実行する（画像は戻せない）。

## Gotchas

- ランチャーのページと注釈のページは別の URL。同じブラウザのセッションで `open` し直すので、ランチャーに戻るときは `$V reset`。
- 注釈の画面は、開いたときに Go から「いま出すべき画像」をもらう。画像を開く（ランチャーで ↵）より先に `?window=editor` を開いていた場合は、Go からの `shot` の通知で出る（こちらが本物のアプリの順番）。
- 座標はビューポートの px。画像は、上の帯 48px と余白 16px のぶん下と右にずれている（672×510 のとき、画像の左上は 16,64）。ビューポートの大きさを変えたら、`#frame` の位置を読み直す。
- クリップボードに入れた目印の画像と、↵ でコピーした注釈入りの画像は、ユーザーの MiniLauncher の履歴にも残る。画像なので `clip restore` では戻せない。報告で伝える。
- ほかのセッションが同時に検証していると、相手の ↵ でクリップボードが書き換わる。画像を入れたら、すぐに候補を出して ↵ まで進める。直前に `osascript -e 'clipboard info'` で、まだ画像が入っていることを見る。
- **ランチャーで「スクリーンショットを撮る」の行を ↵ で実行しない。** サーバー版でも本物の `screencapture -i` が走り、ユーザーの画面に範囲選択が出る。注釈の画面を開くのは `注釈` と打って出る1行（「クリップボードの画像に注釈を入れる」）にし、↵ の前に選ばれている行の文字を読んで確かめる。
- 図形がどこにあるかは、`#canvas` の `getImageData` でその色のピクセルの範囲（左上と右下）を取ると数で分かる。色を図形ごとに変えておく（矢印は赤、囲いは青、テキストは緑）。
- 色と太さ、取り消しの効き方を数で確かめたいときは、`#canvas` の不透明なピクセルを数える（`getImageData`）。同じ図形でも、最初の1回と描き直したあとで数十ピクセルずれることがある（文字の描画）。「増えた・減った・元に戻った」で見る。
- ⌘C と ⌘Z は、本物のアプリではメニュー（編集）を通ることがある。Chromium ではキーイベントとして届くので、その違いは拾えない。
