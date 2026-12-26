import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import panda from "@pandacss/vite";

// 開発サーバーは IPv4 で待つ（Wails の転送は localhost を IPv4 でつなぐ）。画面は Wails の
// オリジンから開かれるので、ホットリロードの WebSocket は Vite に直接つながせる。
const host = "127.0.0.1";
const port = 9245;

export default defineConfig(({ mode }) => ({
  plugins: [panda(), solid()],
  server: {
    host,
    port,
    strictPort: true,
    hmr: { protocol: "ws", host, port },
    // テストは config.go と assets/update-window.html も読む。これがないと、読む先だけを変えたときに、
    // Vitest のキャッシュのせいで読み込みを断られる。開発サーバーには、ほかのファイルを配らせない。
    fs: mode === "test" ? { allow: [".."] } : {},
  },
  build: { outDir: "dist", emptyOutDir: true },
  // 見た目を確かめるテスト（src/test/look.ts）が、Panda の作る CSS を読む。
  test: { environment: "happy-dom", css: { include: [/index\.css/] }, setupFiles: ["src/test/setup.ts"], include: ["src/**/*.test.{ts,tsx}"] },
}));
