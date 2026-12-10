import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import panda from "@pandacss/vite";

export default defineConfig({
  plugins: [panda(), solid()],
  server: { port: 9245, strictPort: true },
  build: { outDir: "dist", emptyOutDir: true },
});
