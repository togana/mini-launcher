# frontend-solid（試作）

`frontend/` の画面を Solid 2 + Panda CSS v2 + Vite で書き直す試作。いまはランチャーとクリップボード履歴の一覧だけで、設定画面とプレビューはない。見た目は `frontend/style.css` の値をそのまま Panda のトークンに移している。

```bash
FRONTEND=solid ./build.sh          # npm ci → vite build → go build -tags production,solid
```

- 画面は `frontend-solid/dist` を `go:embed` する（`frontend_solid.go`）。タグなしのビルドはこれまでどおり `frontend/` を使う（`frontend_vanilla.go`）。
- Go の呼び出しは npm の `@wailsio/runtime`（Go 側の Wails と同じ 3.1.0）。
- Panda v2 はプリセットを自動で入れないので、`panda.config.ts` で `@pandacss/preset-base` を指定している。`jsxFramework: "solid-v2"`。
- 検証スキルでは `FRONTEND=solid .claude/skills/verify-minilauncher/scripts/verify.sh build` で試作版を起動できる。
