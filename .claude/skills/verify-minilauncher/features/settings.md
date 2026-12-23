# 設定画面

ランチャーか履歴を開いた状態で ⌘, を押すと、設定画面に切り替わります。↑↓ で項目を選びます。履歴に残す件数と期間は ←→ で変え、変更はその場で `settings.json` に保存されます。ショートカットは ↵ を押してからキーを押すと記録されます。⌫ で、その項目を既定値に戻します。

## Sub-features

- `settings-open`: ⌘, または右上の「設定」ボタンで開き、もう一度 ⌘, を押すか ⇥ で元の画面に戻る。esc で閉じる。
- `settings-count`: 「履歴に残す件数」を ←→ で変える（50 / 100 / 200 / 500 / 1,000）。`settings.json` の `clipboard.maxEntries` に入る。
- `settings-days`: 「履歴を残す期間」を ←→ で変える（1〜180 日、1 年、無期限）。`clipboard.keepDays` に入る（0 が無期限）。
- `settings-size`: 「履歴の合計サイズ」を ←→ で変える（100 / 250 / 500 MB、1 / 2 / 5 / 10 GB、上限なし）。`clipboard.maxMegabytes` に入る（0 が上限なし）。
- `settings-confirm`: 件数を減らす・期間を短くすることで消える履歴があると、消える件数を出して確認を待つ。↵（または「消して変更」）で確定し、esc で取り消す。
- `settings-reset`: ⌫ で、その項目を既定値（1,000 件・無期限・1 GB・⌃Space・⇧⌘V）に戻す。
- `settings-shortcut`: ↵ のあとに押したキーを、グローバルショートカットとして記録する（サーバー版では登録できない）。
- `settings-usage`: 下の端に、履歴の件数・大きさと、保存先が出る。

## How to get to it (user POV)

- ランチャーか履歴の画面で ⌘, を押す。
- 画面右上の「設定」ボタン（`#settings-button`）をクリックする。
- メニューバーのアイコン →「設定…」（サーバー版では未確認）。

## Driving it with verify.sh

Preconditions:

- `$V doctor` が `=> 操作してよい` を出している。
- `$V reset` 直後のランチャーのビューにいる。
- 検証用の `settings.json` が、まだない（既定値）か、自分で変えた値だけになっている。

- **⌘, で開く。** `$V ab press Meta+Comma` と `$V ab wait 600` を実行する。`$V ab snapshot` に `listbox "設定項目"` があり、次の4行が並んでいる。
  - `option "ランチャーを開く ⌃ Space" [selected]`
  - 「クリップボード履歴を開く ⇧ ⌘ V」
  - 「履歴に残す件数 減らす 1,000 件 増やす」
  - 「履歴を残す期間 減らす 無期限 増やす」
  - 「履歴の合計サイズ 減らす 1 GB 増やす」

  `$V shot settings-open` を実行する。
- **ボタンで開く。** `$V reset` のあと、`$V ab click '#settings-button'` を実行する。上と同じ画面になる。
- **件数を減らす。** `$V ab press ArrowDown`、`$V ab press ArrowDown`、`$V ab press ArrowLeft`、`$V ab wait 600` を実行する。行が「履歴に残す件数 … 500 件」になる。`$V evidence settings-count` を実行する。`settings-count.settings.json` が `"maxEntries": 500` になっている。`$V shot settings-count-after` を実行する。
- **既定値に戻す。** 同じ行で `$V ab press Backspace` と `$V ab wait 600` を実行する。行が「1,000 件」に戻り、`settings.json` の `maxEntries` も 1000 に戻る。
- **消える履歴の確認。** この手順だけ前提が違う。起動の前に、`$V build`、`$V seed-history 60`、`$V launch`、`$V doctor`、`$V open` の順に実行し、検証用の履歴に 60 件を入れておく。そのあと、次の順に操作する。
  1. `$V ab press Meta+Comma`、`$V ab press ArrowDown`、`$V ab press ArrowDown` を実行し、`$V ab press ArrowLeft` を 3 回実行する（1,000 → 500 → 200 → 100 件）。行が 100 件になり、`settings.json` が `"maxEntries": 100` になる（消えるものがないので、すぐ変わる）。
  2. もう一度 `$V ab press ArrowLeft` を実行する。行が「履歴に残す件数 減らす 50 件 増やす 消して変更」になり、`#settings-note` が「50 件にすると、古い 10 件が消えます。」になる。`settings.json` はまだ 100 のまま。`$V shot settings-confirm` を実行する。
  3. `$V ab press Escape` を実行する。行が 100 件に戻り、`$V history | wc -l` は 60 のまま。
  4. もう一度 ArrowLeft を押し、`$V ab press Enter` を実行する。行が 50 件になり、`settings.json` が `"maxEntries": 50` になる。`$V history | wc -l` が 50 になり、残るのは新しいほうの `mlverify-seed-1`〜`50`。`#usage-amount` が「クリップボード履歴 50 件・…」になる。`$V evidence settings-confirm` を実行する。
- **ショートカット（失敗の形を確かめる）。** 1行目で `$V ab press Enter` を実行する。行が「キーを押してください」になる。`$V ab press F17` を実行すると、`#settings-note` が「このキーは登録できませんでした（… global shortcuts are not supported on this platform）」になる。`$V ab press Escape` で取り消す。これは **サーバー版の制約** で、本物の登録は未確認として報告する。
- **元の画面に戻る。** `$V ab press Meta+Comma` を実行する。ランチャーの検索欄に戻る。

## Gotchas

- サーバー版では、グローバルショートカットがそもそも登録されない（起動ログに「登録できませんでした」が2行出るのが正常）。ショートカットの記録・重複の拒否・⌘V などの禁止は、画面の文までしか確かめられない。
- 検証用インスタンスの HOME は空なので、設定は毎回既定値から始まる。ユーザーの `settings.json` を読んだり書いたりすることはない。それを確かめるのが `$V doctor` の HOME の行。
- 設定画面の下の端に出る保存先は `~/Library/Application Support/MiniLauncher` と表示されるが、実際の場所は `$RUN/home/…`（HOME を差し替えているため）。
- 期間の「無期限」と、件数の既定の「1,000 件」より先（「増やす」）は無効になっている（`button "増やす" [disabled]`）。既定のまま → を押しても件数は変わらない。
- 確認待ちのまま ⌘, や ⇥ で画面を離れたときの扱いは、この地図ではまだ確かめていない。
- 消える履歴を作るのに `pbcopy` を何十回も繰り返さない。ユーザーの MiniLauncher も同じコピーを記録するので、ユーザーの本物の古い履歴が押し出されて消える（元に戻せない）。必ず `$V seed-history` を使う。
