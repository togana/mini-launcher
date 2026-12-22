/*
この oracle は、注釈の画面が画像をどの大きさで出すかの約束を受け持つ。受け持つコードは src/features/editor/editor.tsx#Editor。

```ts
Retina（2 倍）で撮った 800×600 ピクセルの画像      // → 400×300 で出す（画面で見えていた大きさ）
ウィンドウに収まらない大きな画像                 // → 縦横の比のまま、余白の内側いっぱいに縮める
Go が画像に合わせて作ったウィンドウ               // → 画面の広さが足りていれば、必ず等倍で出る
```

- 画像の大きさ（fits the window）

大きさは CSS の式で決まるので、ドライバーがブラウザの代わりに式を計算する。ウィンドウの大きさは、Go の editorSize（editor.go）の
説明のとおりにモデルが決める。帯と余白の大きさは、Go の config.go から読む（画面側の値と、手で合わせてある）。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, violation, type Observation } from "@tanstack/oracles";
import goConfig from "../../../../config.go?raw";
import { css } from "../../../styled-system/css";
import { SHOT } from "../../test/backend";
import { openEditor } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

// scale は、画像の何ピクセルが画面の 1px か（0 は、分からなかったとき）。
type Shot = { width: number; height: number; scale: number };
// 画像を順に出し、最後に閉じる。windows は、どの画像のあとでも計算する、ウィンドウの大きさ。
type History = { shots: Shot[]; area: { width: number; height: number }; windows: { width: number; height: number }[] };
const shotArb: fc.Arbitrary<Shot> = fc.record({ width: fc.integer({ min: 1, max: 6000 }), height: fc.integer({ min: 1, max: 4000 }), scale: fc.constantFrom(0, 1, 1.5, 2, 3) });
const windowArb = fc.record({ width: fc.integer({ min: 660, max: 3000 }), height: fc.integer({ min: 360, max: 2000 }) });
const historyArb: fc.Arbitrary<History> = fc.record({
  shots: fc.array(shotArb, { minLength: 1, maxLength: 3 }),
  area: fc.record({ width: fc.integer({ min: 1024, max: 3840 }), height: fc.integer({ min: 640, max: 2160 }) }),
  windows: fc.array(windowArb, { minLength: 1, maxLength: 3 }),
});

// ── モデル ───────────────────────────────────────────────

const go = (name: string) => {
  const found = new RegExp(`^\\s*${name}\\s*=\\s*(\\d+)`, "m").exec(goConfig);
  if (!found) throw new Error(`config.go に ${name} がない`);
  return Number(found[1]);
};
const PADDING = go("editorPadding");
const BARS = go("editorToolbarHeight") + go("editorFooterHeight");
const STATES = ["natural size", "too wide", "too tall", "scale unknown", "retina", "go window, natural size", "go window, screen too small", "smaller than the least window"] as const;

type Size = { width: number; height: number };
const natural = ({ width, height, scale }: Shot): Size => ({ width: width / (scale || 1), height: height / (scale || 1) });
// 余白の内側に、比を保って収める。広げはしない。
const fit = (shot: Shot, window: Size): Size => {
  const full = natural(shot);
  const shrink = Math.min(1, (window.width - 2 * PADDING) / full.width, (window.height - BARS - 2 * PADDING) / full.height);
  return { width: full.width * shrink, height: full.height * shrink };
};
// Go が作るウィンドウ。等倍で入る大きさで、画面の 9 割までにする。
const goWindow = (shot: Shot, area: Size): Size => {
  const full = natural(shot);
  const side = (size: number, least: number, most: number) => Math.max(least, Math.min(Math.ceil(size), Math.floor((most * 9) / 10)));
  return { width: side(full.width + 2 * PADDING, go("editorMinWidth"), area.width), height: side(full.height + BARS + 2 * PADDING, go("editorMinHeight"), area.height) };
};
const windowsOf = (h: History, shot: Shot) => [goWindow(shot, h.area), ...h.windows];
const ratioOf = (shot: Shot) => shot.width / shot.height;

function simulate(h: History) {
  const states = new Set<string>();
  const shown = h.shots.map((shot) => {
    if (shot.scale === 0) states.add("scale unknown");
    if (shot.scale > 1) states.add("retina");
    return windowsOf(h, shot).map((window, i) => {
      const full = natural(shot);
      const size = fit(shot, window);
      const whole = size.width >= full.width - 1e-6;
      if (whole) states.add(i === 0 ? "go window, natural size" : "natural size");
      else if (i === 0) states.add("go window, screen too small");
      else states.add(Math.abs(size.width - (window.width - 2 * PADDING)) < 1e-6 ? "too wide" : "too tall");
      if (i === 0 && whole && window.width === go("editorMinWidth") && window.height === go("editorMinHeight")) states.add("smaller than the least window");
      return size;
    });
  });
  return { shown, states: [...states] };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
let token = 700_000;

// frame の width の式を計算する。使っているのは min( )・px・vw・vh と四則だけで、それ以外は読めない（-1）。
function measure(asked: string, window: Size): number {
  const js = asked
    .replace(/(\d+(?:\.\d+)?(?:e[+-]?\d+)?)(px|vw|vh)/g, (_, n, unit) => `(${n}*${unit === "px" ? 1 : (unit === "vw" ? window.width : window.height) / 100})`)
    .replace(/\bcalc\b/g, "")
    .replace(/\bmin\b/g, "Math.min");
  if (!/^(?:Math\.min|[\d.eE+\-*/(),\s])+$/.test(js)) return -1;
  return new Function(`return ${js}`)() as number;
}

async function driver(h: History, observe: Observe) {
  // happy-dom は min( ) を使った大きさを読めずに捨てるので、画面が指定した式を、別の名前でも残しておく。
  const ASKED = "--asked-width";
  const { setProperty, removeProperty } = CSSStyleDeclaration.prototype;
  const set = vi.spyOn(CSSStyleDeclaration.prototype, "setProperty").mockImplementation(function (this: CSSStyleDeclaration, name, value, priority) {
    if (name === "width") setProperty.call(this, ASKED, value);
    setProperty.call(this, name, value, priority);
  });
  const remove = vi.spyOn(CSSStyleDeclaration.prototype, "removeProperty").mockImplementation(function (this: CSSStyleDeclaration, name) {
    if (name === "width") removeProperty.call(this, ASKED);
    return removeProperty.call(this, name);
  });
  const first = (token += 10);
  const shotAt = (i: number) => ({ ...SHOT, ...h.shots[i], id: `shot-${first + i}`, url: `/plugin/screenshot/image/shot-${first + i}`, token: first + i });
  const screen = await openEditor(backend, shotAt(0));
  try {
    const frame = screen.$("#frame")!;
    const widthOf = () => frame.style.getPropertyValue(ASKED);
    // CSS は効かないので、見えているかは、隠すクラスが付いているかで見る。
    const hidden = () => css({ display: "none" }).split(" ").every((name) => frame.classList.contains(name));
    for (const [i, shot] of h.shots.entries()) {
      if (i > 0) {
        screen.shot(shotAt(i));
        flush();
      }
      const ratio = /^([\d.]+)\s*\/\s*([\d.]+)$/.exec(frame.style.getPropertyValue("aspect-ratio"));
      const sizes = windowsOf(h, shot).map((window) => {
        const width = measure(widthOf(), window);
        return { width, height: ratio ? (width * Number(ratio[2])) / Number(ratio[1]) : 0 };
      });
      observe(`shot ${i + 1}`, { sizes, hidden: hidden(), canvas: { width: screen.canvas.width, height: screen.canvas.height } });
    }
    screen.key("Escape", { code: "Escape" });
    flush();
    observe("closed", { width: widthOf(), ratio: frame.style.getPropertyValue("aspect-ratio"), hidden: hidden() });
  } finally {
    set.mockRestore();
    remove.mockRestore();
    screen.dispose();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => object) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: { ...(o.value as object), ...change(o.value) } } : o));
const scaled = (by: number) => (v: any) => ({ sizes: v.sizes.map((s: Size) => ({ width: s.width * by, height: s.height * by })) });
const constructed = (name: string, enters: string[], start: Partial<History>) => ({ name, enters, build: (g: History): History => ({ ...g, ...start }) });
const RETINA: Shot = { width: 1600, height: 1200, scale: 2 };
const LIST = [
  constructed("a retina shot", ["retina", "natural size", "go window, natural size"], { shots: [RETINA], area: { width: 1512, height: 900 }, windows: [{ width: 900, height: 800 }] }),
  constructed("too large for the screen", ["go window, screen too small", "too wide", "too tall"], { shots: [{ width: 5120, height: 2880, scale: 1 }], area: { width: 1512, height: 900 }, windows: [{ width: 700, height: 1500 }, { width: 2500, height: 500 }] }),
  constructed("a tiny shot", ["smaller than the least window"], { shots: [{ width: 20, height: 10, scale: 1 }], area: { width: 1512, height: 900 } }),
  constructed("an unknown scale", ["scale unknown"], { shots: [{ width: 500, height: 200, scale: 0 }, RETINA] }),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];

oracleProperty({
  id: "fits the window",
  resolve: (h: History) => h,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (h: History) => new Set(simulate(h).states),
  owns: ["src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "画像は、画面で見えていた大きさ（ピクセル数 ÷ 倍率。倍率が分からなければ 1 倍）で出す。上の帯・下の案内・まわりの余白を除いた所に収まらないときだけ、縦横の比のまま、ちょうど収まる大きさに縮める。引き伸ばすことはない。Go が画像に合わせて作ったウィンドウでは、画面の 9 割に入る画像なら、必ず等倍で出る。閉じると、枠ごと隠れる。",
    authority:
      "editor.tsx の frameStyle の説明「画像は等倍（Retina なら 2 ピクセルを 1px）で出す。ウィンドウに収まらないときだけ縮める」; editor.go の editorSize の説明「画像を等倍で出せるウィンドウの大きさを返す。画面に収まらないときは、画面のほうに合わせる（画像は、注釈の画面が縮めて出す）」; config.go「上の道具の帯と下のキー案内の高さは、editor.tsx と同じにする」; editor.test.tsx「…画面を空にしてから…」（枠を隠す）",
    limits: "帯と案内の本物の高さ（CSS のクラス）は見ない。ブラウザが式をどう丸めるかは問わない（1/1000px まで見る）。Go の editorSize そのものは、editor_test.go が見る。ウィンドウは、Go が作るいちばん小さい大きさ（660×360）より大きいとする。",
  },
  histories: { arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 30, fixedSeeds: [1], bases: 1, constructed: LIST, fixed: [] },
  check: (h, trace, expected) => {
    const law = "fits the window";
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
    for (const [i, want] of expected.shown.entries()) {
      const at = `shot ${i + 1}`;
      const got = valueAt(trace, at) as { sizes: Size[]; canvas: Size; hidden: boolean };
      for (const [k, size] of want.entries()) {
        const seen = got.sizes[k];
        if (!seen || !near(seen.width, size.width) || !near(seen.height, size.height)) {
          return violation(at, `ウィンドウ ${JSON.stringify(windowsOf(h, h.shots[i])[k])} で、画像が ${JSON.stringify(size)} でなく ${JSON.stringify(seen)} で出る（比は ${ratioOf(h.shots[i])}）`, law);
        }
      }
      if (got.hidden) return violation(at, "画像を出しているのに、枠が隠れている", law);
      const canvas = differs(at, law, got.canvas, { width: h.shots[i].width, height: h.shots[i].height }, "注釈を描く canvas が、画像のピクセル数と違う");
      if (canvas) return canvas;
    }
    return differs("closed", law, valueAt(trace, "closed"), { width: "", ratio: "", hidden: true }, "閉じたのに、画像の枠が残っている") ?? pass;
  },
  calibrations: [
    { name: "Retina の画像が、2 倍の大きさで出る", law: "fits the window", history: { constructed: "a retina shot" }, corrupt: corrupt("shot 1", scaled(2)) },
    { name: "収まらない画像が、余白の分だけはみ出す", law: "fits the window", history: { constructed: "too large for the screen" }, corrupt: corrupt("shot 1", scaled(1.02)) },
    { name: "小さな画像を引き伸ばす", law: "fits the window", history: { constructed: "a tiny shot" }, corrupt: corrupt("shot 1", scaled(30)) },
    { name: "画像を出しているのに、枠が隠れている", law: "fits the window", history: { constructed: "a retina shot" }, corrupt: corrupt("shot 1", () => ({ hidden: true })) },
    { name: "閉じても、枠が見えている", law: "fits the window", history: { constructed: "an unknown scale" }, corrupt: corrupt("closed", () => ({ hidden: false })) },
  ],
});
