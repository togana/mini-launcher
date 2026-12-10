# frontend

MiniLauncher の画面。Solid 2 + Panda CSS v2 + Vite で書き、`npm run build` で作った `dist/` を Go 側が `go:embed` する（`main.go`）。`./build.sh` がビルドまでまとめて行う。

```bash
npm ci
npm run build       # dist/ を作る
npm run typecheck   # 型チェック
```

- Go の呼び出しは npm の `@wailsio/runtime`（Go 側の Wails と同じ 3.1.0）を使う。呼べるメソッドとイベントは `src/wails.ts` にまとめている。
- 色・寸法は `panda.config.ts` のトークン。Panda v2 はプリセットを自動で入れないので、`@pandacss/preset-base` を指定している（`jsxFramework: "solid-v2"`）。preflight は切っていて、最小限のリセットを `globalCss` に書いている。
- 条件で変わる見た目（選択中の行の値、プレビューのある画面の2列など）は `cva` のバリアントで書く。同じプロパティを持つクラスを2つ並べると、どちらが勝つかは CSS の出力順で決まり、指定が効かないことがある。
- `dist/.gitkeep` は、ビルド前のチェックアウトでも `go:embed` と `go test ./...` が通るように残している（`public/.gitkeep` がビルドのたびに戻す）。
- 画面の id・role・ラベルは、検証スキル（`.claude/skills/verify-minilauncher/`）の手順と `parity.sh` が使っている。変えるときはそちらも直す。
