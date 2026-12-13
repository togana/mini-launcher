# frontend

MiniLauncher の画面。Solid 2 + Panda CSS v2 + Vite で書き、`npm run build` で作った `dist/` を Go 側が `go:embed` する（`main.go`）。`./build.sh` がビルドまでまとめて行う。

```bash
npm ci
npm run build       # dist/ を作る
npm run dev         # 開発サーバー。FRONTEND_DEVSERVER_URL=http://127.0.0.1:9245 go run . と組み合わせる（docs/development.md の「テストと開発サーバー」）
npm run typecheck   # 型チェック
npm test            # テスト（vitest + happy-dom）
```

- Go の呼び出しは npm の `@wailsio/runtime`（Go 側の Wails と同じ 3.1.0）を使う。呼べるメソッドとイベントは `src/api/wails.ts` にまとめている。
- ファイル名はケバブケース。
- 色・寸法は `panda.config.ts` のトークン。Panda v2 はプリセットを自動で入れないので、`@pandacss/preset-base` を指定している（`jsxFramework: "solid-v2"`）。preflight は切っていて、最小限のリセットを `globalCss` に書いている。
- 条件で変わる見た目（選択中の行の値、プレビューのある画面の2列など）は `cva` のバリアントで書く。同じプロパティを持つクラスを2つ並べると、どちらが勝つかは CSS の出力順で決まり、指定が効かないことがある。
- `dist/.gitkeep` は、ビルド前のチェックアウトでも `go:embed` と `go test ./...` が通るように残している（`public/.gitkeep` がビルドのたびに戻す）。
- 画面の id・role・ラベルは、検証スキル（`.claude/skills/verify-minilauncher/`）の手順と `parity.sh` が使っている。変えるときはそちらも直す。

## src の構成

上の層は下の層を使ってよいが、逆向きと、同じ層の features どうしの import はしない。

```
main.tsx
app/                 いちばん上。features をつなぐ
  app.tsx            画面の並び。状態は持たない
  create-panel.ts    いまのモード、開く・閉じる・実行、キーと Go からのイベントの振り分け
  header.tsx         検索欄・見出し・ビューの切り替え・設定ボタン
features/
  launcher/          一覧を出すビュー（ランチャーと履歴）
    create-launcher.ts  検索結果・選択・プレビュー・削除の状態と操作
    result-list.tsx     一覧と、結果がないときの文
    preview.tsx         プレビュー
  settings/          設定画面
    create-settings.ts  行の選択・キーの記録・値の変更の状態と操作
    settings-panel.tsx  設定項目の一覧と説明
    setting-value.tsx   行の右側の値（キー、‹ 値 ›）
    rows.ts             設定の行の形と、値の前後
    keys.ts             キーの記録で使う、キーボードイベントの読み方
  editor/            スクリーンショットに注釈を入れる画面（別のウィンドウ。main.tsx が ?window=editor で出し分ける）
    create-editor.ts    画像・道具・色・図形の一覧・テキスト入力の状態と、描く・動かす・取り消す・コピーする操作
    editor.tsx          道具の帯、画像と注釈の canvas、テキストの入力欄
    shapes.ts           図形の形と、canvas への描き方（画面に出すときとコピーするときで同じものを使う）、つかめる場所の判定
ui/                  見た目の部品と、キー・マウスの読み方（input.ts）。api も features も知らない
api/wails.ts         Go の呼び出しとイベント。いちばん下
```

状態と操作は `create-*.ts`（コンポーネントを持たない関数）に、見た目は `.tsx` に分ける。`.tsx` は受け取った値を出し、操作を呼ぶだけにする。

## テスト

`src/app/*.test.tsx` は、画面全体（`<App />`）を happy-dom の上に出し、ユーザーと同じ入口（キー、入力、クリック、Go からのイベント）で動かして、検証スキルと同じ id・role で結果を読む。Go 側は `@wailsio/runtime` を差し替えた代わり（`src/test/backend.ts`）が受け、画面が何を頼んだかを残す。`create-*.ts` の中の作りには触れないので、作りを変えてもテストはそのまま使える。

- `src/test/backend.ts`: Go の代わり。返事の差し替え（`handlers`）、頼まれたことの記録（`argsOf`）、Go からのイベント（`emit`）。
- `src/test/screen.tsx`: 画面を開いて動かす道具（`key` `type` `click` `show`）と、読む道具（`rows` `hints` `note`）。
- 注釈の画面（`<Editor />`）は `src/features/editor/editor.test.tsx` が同じやり方で確かめる。`openEditor` で開き、canvas の上の画面の px で押す・引く（`press` `drag`）。happy-dom の canvas は描けないので、描く命令を覚えるだけの代わり（`src/test/canvas.ts`）に差し替えて、画面に見えているはずの注釈（`drawn`）と、コピーで送る画像（`output`）を読む。送った先は `backend.posts` に残る。隠しているか（画像がないときの枠、打っていないときの入力欄）は、Panda が `display: none` に付けるクラスの有無で見る。
- 計算だけの関数（`rows.ts` `keys.ts` `ui/format.ts`）は、隣の `*.test.ts` で直接確かめる。
- happy-dom は CSS を当てないので、見た目（色、表示・非表示、並び）は確かめていない。そこは検証スキルの `parity.sh` がスクリーンショットで比べる。canvas に実際に出る絵（矢印の形、影、文字の縁）と、コピーされる PNG の中身も、ここでは確かめていない。
