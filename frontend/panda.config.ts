import { defineConfig } from "@pandacss/dev";

const color = (light: string, dark: string) => ({ value: { base: light, _osDark: dark } });

export default defineConfig({
  presets: ["@pandacss/preset-base"],
  preflight: false,
  include: ["./src/**/*.{ts,tsx}"],
  outdir: "styled-system",
  jsxFramework: "solid-v2",
  theme: {
    extend: {
      tokens: {
        sizes: {
          row: { value: "44px" },
          icon: { value: "32px" },
        },
        spacing: {
          gutter: { value: "16px" },
          gap: { value: "12px" },
        },
        fonts: {
          ui: {
            value:
              '-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", sans-serif',
          },
        },
      },
      semanticTokens: {
        colors: {
          surface: color("#f7f7f8", "#1f2023"),
          raised: color("#ffffff", "#2c2d31"),
          ink: color("#1b1c1f", "#f2f2f3"),
          ink2: color("#55575d", "#b0b2b7"),
          ink3: color("#606369", "#9ea1a7"),
          hairline: color("rgba(0, 0, 0, 0.1)", "rgba(255, 255, 255, 0.09)"),
          select: color("rgba(0, 0, 0, 0.07)", "rgba(255, 255, 255, 0.09)"),
          accent: color("#007d9c", "#00add8"),
        },
      },
    },
  },
  globalCss: {
    ":root": { colorScheme: "light dark" },
    "*": { boxSizing: "border-box" },
    "html, body, #root": { height: "100%", margin: 0 },
    body: {
      overflow: "hidden",
      bg: "surface",
      color: "ink",
      font: '14px/1.3 {fonts.ui}',
      WebkitFontSmoothing: "antialiased",
      WebkitUserSelect: "none",
      userSelect: "none",
      cursor: "default",
    },
    kbd: {
      display: "inline-grid",
      placeItems: "center",
      minWidth: "20px",
      height: "18px",
      padding: "0 5px",
      borderRadius: "4px",
      bg: "select",
      color: "ink",
      font: "inherit",
      fontSize: "11px",
    },
  },
});
