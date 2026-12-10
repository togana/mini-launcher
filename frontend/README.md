# frontend

MiniLauncher の画面。Solid 2 + Panda CSS v2 + Vite で書き、`npm run build` で作った `dist/` を Go 側が `go:embed` する（`main.go`）。`./build.sh` がビルドまでまとめて行う。

```bash
npm ci
npm run build       # dist/ を作る
npm run dev         # 開発サーバー。FRONTEND_DEVSERVER_URL=http://127.0.0.1:9245 go run . と組み合わせる（ルートの README の「開発」）
npm run typecheck   # 型チェック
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
    create-editor.ts    画像・道具・色・図形の一覧・テキスト入力の状態と、描く・取り消す・コピーする操作
    editor.tsx          道具の帯、画像と注釈の canvas、テキストの入力欄
    shapes.ts           図形の形と、canvas への描き方（画面に出すときとコピーするときで同じものを使う）
ui/                  見た目の部品。api も features も知らない
api/wails.ts         Go の呼び出しとイベント。いちばん下
```

状態と操作は `create-*.ts`（コンポーネントを持たない関数）に、見た目は `.tsx` に分ける。`.tsx` は受け取った値を出し、操作を呼ぶだけにする。
