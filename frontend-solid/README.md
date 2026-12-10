# frontend-solid（試作）

`frontend/` の画面を Solid 2 + Panda CSS v2 + Vite で書き直したもの。ランチャー・クリップボード履歴（プレビューつき）・設定画面のすべてがある。見た目は `frontend/style.css` の値をそのまま Panda のトークンに移していて、`parity.sh` で記録を比べると今の画面とテキストもスクリーンショットも一致する（2026-12-11 時点）。

```bash
FRONTEND=solid ./build.sh          # npm ci → vite build → go build -tags production,solid
```

- 画面は `frontend-solid/dist` を `go:embed` する（`frontend_solid.go`）。タグなしのビルドはこれまでどおり `frontend/` を使う（`frontend_vanilla.go`）。
- Go の呼び出しは npm の `@wailsio/runtime`（Go 側の Wails と同じ 3.1.0）。
- Panda v2 はプリセットを自動で入れないので、`panda.config.ts` で `@pandacss/preset-base` を指定している。`jsxFramework: "solid-v2"`。
- 条件で変わる見た目（選択中の行の値、プレビューのある画面の2列など）は `cva` のバリアントで書く。同じプロパティを持つクラスを2つ並べると、どちらが勝つかは CSS の出力順で決まり、指定が効かないことがある。
- 検証スキルでは `FRONTEND=solid .claude/skills/verify-minilauncher/scripts/verify.sh build` で試作版を起動できる。比べるときは `SKIP_BUILD_SH=1 FRONTEND=solid .claude/skills/verify-minilauncher/scripts/parity.sh record <dir>`。
