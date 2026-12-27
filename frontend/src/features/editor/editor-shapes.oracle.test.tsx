/*
この oracle は、注釈の画面で置いた図形が、どんな絵になり、どこをつかめ、長い文字でも重くならないかの約束を受け持つ。
置いた図形の場所と色は editor.oracle.test.tsx、送る画像の中身は editor-output.oracle.test.tsx が受け持つ。
受け持つコードは src/features/editor/shapes.ts。

```ts
黄色の文字                               // → 黒い縁取りの上に、黄色の文字。影はない
影の付いた矢印のあとに、文字を置く           // → 文字に影は移らない。順を入れ替えても、どちらの絵も同じ
太さ「大」の囲いの線から、画面で 10px 外      // → つかめる（線の半分 4px と、つかみしろ 6px）。10.5px 外ではつかめない
100 行の文字の上でマウスを動かし続ける        // → 幅を測るのは、行ごとに 1 回だけ
選んである文字を、何コマも引いて動かす        // → 幅は 1 回も測り直さない
```

影・点線・色は、canvas が覚えている設定で決まり、次に描くものへそのまま残る。だから、1 つの図形だけを描いて確かめても、
設定の消し忘れは見えない。並びでは、種類の違う図形と、選んだ印・つまみを、いろいろな順に重ねて描く。

動かした文字は新しい図形になるので、幅を図形ごとに覚えるだけだと、選んだ印を描くコマごとに測り直す。描き直しは 1 コマに
1 回へまとまるので、一度に引いて離しても見えない。並びでは、1 コマずつ描かせながら引き、途中で esc を押すこともある。

- 図形の絵（shape picture）
- つかめる範囲（grab reach）
- 長い文字でも重くならない（long text stays cheap）

絵のモデルは、矢印の頂点の数や場所は言わない。先がとがっている、先へ太くなる、左右が同じ、といった、見て分かることだけを言う。
つかめる範囲のモデルは、図形の線からの離れだけで決める。どちらも、ドライバーは、マウスとキーで置いた図形を、テスト用の canvas と
帯の案内から読む。境目は、ちょうどの所と 0.5px 外の両方にマウスを置く。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import type { Paint, Style } from "../../test/canvas";
import { openEditor, type EditorScreen } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 共通 ─────────────────────────────────────────────────

type Point = [number, number];
type Observe = (checkpoint: string, value: unknown) => void;
const KINDS = ["arrow", "rect", "text"] as const;
type Kind = (typeof KINDS)[number];
// 帯の色（左から）と、文字に付く縁の色。
const COLORS = ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#1b1c1f", "#ffffff"];
const BRIGHT = ["#ffcc00", "#ffffff"];
// 帯の太さ（小・中・大）ごとの、線の太さと文字の大きさ（画面の px）。
const STROKES = [3, 5, 8];
const FONTS = [16, 24, 36];
const LINE = 1.3;
const KNOB = 4.5;

const near = (n: number) => Math.round(n * 1000) / 1000 + 0;
const nextFrame = async () => {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  flush();
};
const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: change(o.value) } : o));

let token = 1_200_000;
async function opened(zoom: number, work: (screen: EditorScreen) => Promise<void>) {
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  const screen = await openEditor(backend, shot);
  try {
    screen.display.zoom = zoom;
    await work(screen);
  } finally {
    screen.dispose();
  }
}
const press = (screen: EditorScreen, id: string) => {
  screen.click(screen.$("#" + id)!);
  flush();
};
// 画面の px で、from から to まで引いて置く。文字は、from を押して打つ。
function place(screen: EditorScreen, kind: Kind, from: Point, to: Point, text: string) {
  press(screen, `tool-${kind}`);
  if (kind === "text") {
    screen.press(...from);
    screen.release(...from);
    flush();
    screen.write(text);
    flush();
    screen.key("Enter", { code: "Enter" });
  } else screen.drag(from, to);
  flush();
}

// ── 図形の絵: 並びとモデル ──────────────────────────────────

// back は、右下から左上へ引くこと。
type Item = { kind: Kind; color: number; size: number; back: boolean };
// picked と over は、選んでおく図形と、マウスを載せておく図形の番号（図形の数で割った余り）。
type History = { zoom: number; items: Item[]; picked: number | null; over: number | null };
const itemArb: fc.Arbitrary<Item> = fc.record({ kind: fc.constantFrom(...KINDS), color: fc.nat(5), size: fc.nat(2), back: fc.boolean() });
const historyArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(1, 0.5),
  items: fc.array(itemArb, { minLength: 1, maxLength: 4 }),
  picked: fc.option(fc.nat(3)),
  over: fc.option(fc.nat(3)),
});
const TEXT = "ab\nc";
// k 番目の図形を置く四角（画面の px。画像は 800×600 で、倍率 0.5 なら画面では 400×300）。
const slot = (h: History, k: number) => {
  const [x, y] = [(60 + (k % 2) * 390) * h.zoom, (60 + Math.floor(k / 2) * 280) * h.zoom];
  return { a: [x, y] as Point, b: [x + 260 * h.zoom, y + 180 * h.zoom] as Point };
};
const endsOf = (h: History, k: number): [Point, Point] => {
  const { a, b } = slot(h, k);
  return h.items[k].back && h.items[k].kind !== "text" ? [b, a] : [a, b];
};
// 図形をつかめる場所（つまみの外）。
const gripOf = (h: History, k: number): Point => {
  const { a, b } = slot(h, k);
  const { kind } = h.items[k];
  return kind === "rect" ? [a[0], (a[1] + b[1]) / 2] : kind === "arrow" ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : [a[0] + 3, a[1]];
};

// 見て分かる絵。座標と太さは画像のピクセル。
type Picture =
  | { kind: "arrow"; tail: Point; tip: Point; color: string; closed: boolean; even: boolean; widening: boolean; within: boolean; shadow: boolean; rim: { color: string; around: boolean; round: boolean; shadow: boolean; dashed: boolean } }
  | { kind: "rect"; x: number; y: number; w: number; h: number; color: string; width: number; round: boolean; shadow: boolean; dashed: boolean }
  | { kind: "text"; lines: { text: string; x: number; y: number }[]; size: number; bold: boolean; color: string; outline: string; width: number; round: boolean; under: boolean; shadow: boolean; dashed: boolean }
  | { kind: "knob"; at: Point; r: number; fill: string; rim: string; alone: boolean; shadow: boolean; dashed: boolean }
  | { kind: "frame"; x: number; y: number; w: number; h: number; colors: string[]; filled: boolean; alone: boolean; shadow: boolean }
  | { kind: "unknown"; op: string };

const pictureOf = (h: History, k: number): Picture => {
  const { kind, color: c, size } = h.items[k];
  const color = COLORS[c];
  const [from, to] = endsOf(h, k).map((p) => p.map((n) => near(n / h.zoom)) as Point);
  if (kind === "arrow") return { kind, tail: from, tip: to, color, closed: true, even: true, widening: true, within: true, shadow: true, rim: { color, around: true, round: true, shadow: false, dashed: false } };
  if (kind === "rect") {
    return { kind, x: Math.min(from[0], to[0]), y: Math.min(from[1], to[1]), w: Math.abs(to[0] - from[0]), h: Math.abs(to[1] - from[1]), color, width: near(STROKES[size] / h.zoom), round: true, shadow: true, dashed: false };
  }
  const px = FONTS[size] / h.zoom;
  // 押した所が 1 行目の縦の中央。文字の並ぶ線は、テスト用の canvas では、行の中央から文字の大きさの 0.4 倍下。
  const lines = TEXT.split("\n").map((text, i) => ({ text, x: from[0], y: near(from[1] + (i * LINE + 0.4) * px) }));
  return { kind, lines, size: near(px), bold: true, color, outline: BRIGHT.includes(color) ? "dark" : "white", width: near(px * 0.28), round: true, under: true, shadow: false, dashed: false };
};
// 選んだ印と、マウスの下の図形のつまみ。
const marksOf = (h: History, k: number, picked: boolean): Picture[] => {
  const { kind, size } = h.items[k];
  const r = near(KNOB / h.zoom);
  const { a, b } = slot(h, k);
  const [x0, y0, x1, y1] = [...a, ...b].map((n) => near(n / h.zoom));
  const knob = (at: Point): Picture => ({ kind: "knob", at, r, fill: "white", rim: "dark", alone: true, shadow: false, dashed: false });
  if (kind === "arrow") return endsOf(h, k).map((p) => knob(p.map((n) => near(n / h.zoom)) as Point));
  if (kind === "rect") return [knob([x0, y0]), knob([x1, y0]), knob([x0, y1]), knob([x1, y1])];
  if (!picked) return [];
  const px = FONTS[size] / h.zoom;
  // いちばん長い行は 2 文字で、テスト用の canvas では、1 文字が文字の大きさの半分の幅。
  return [{ kind: "frame", x: near(x0 - r), y: near(y0 - (px * LINE) / 2 - r), w: near(px + 2 * r), h: near(2 * px * LINE + 2 * r), colors: ["white", "dark"], filled: true, alone: true, shadow: false }];
};

// つまみどうしを描く順は決めていないので、続いているつまみは、場所の順に並べ直す。
const tidy = (list: Picture[]): Picture[] => {
  const key = (p: Picture) => (p.kind === "knob" ? p.at[1] * 10_000 + p.at[0] : 0);
  const out: Picture[][] = [];
  for (const p of list) {
    if (p.kind === "knob" && out.at(-1)?.[0].kind === "knob") out.at(-1)!.push(p);
    else out.push([p]);
  }
  return out.flatMap((run) => run.sort((a, b) => key(a) - key(b)));
};

const STATES = ["arrow", "rect", "text", "drawn backwards", "text after a shadow", "shadow after a text", "bright text", "dark text", "picked text under another shape's knobs", "picked shape", "over a shape", "shrunk"] as const;
function simulate(h: History) {
  const n = h.items.length;
  const picked = h.picked === null ? null : h.picked % n;
  const over = h.over === null ? null : h.over % n;
  const shapes = h.items.map((_, k) => pictureOf(h, k));
  const marks = h.items.flatMap((_, k) => (k === picked || k === over ? marksOf(h, k, k === picked) : []));
  const states = new Set<string>(h.items.map((item) => item.kind));
  if (h.zoom < 1) states.add("shrunk");
  h.items.forEach((item, k) => {
    if (item.back && item.kind !== "text") states.add("drawn backwards");
    if (item.kind === "text") states.add(BRIGHT.includes(COLORS[item.color]) ? "bright text" : "dark text");
    const before = h.items[k - 1];
    if (before && before.kind !== "text" && item.kind === "text") states.add("text after a shadow");
    if (before && before.kind === "text" && item.kind !== "text") states.add("shadow after a text");
  });
  if (picked !== null) states.add("picked shape");
  if (over !== null && over !== picked && h.items[over].kind !== "text") {
    states.add("over a shape");
    if (picked !== null && h.items[picked].kind === "text") states.add("picked text under another shape's knobs");
  }
  return { screen: tidy([...shapes, ...marks]), copy: shapes, states: [...states] };
}

// ── 図形の絵: ドライバー ───────────────────────────────────

const hasShadow = (s: Style) => !/^transparent$|,\s*0\)$/.test(s.shadowColor) && s.shadowBlur > 0 && s.shadowOffsetY > 0;
const hasDashes = (s: Style) => s.lineDash.length > 0;
// 白・黒っぽい色は、そう呼ぶ。ほかは、そのまま。
const shade = (color: string) => (color === "#ffffff" ? "white" : /^rgba\(0, 0, 0, 0\.[5-9]\d*\)$/.test(color) ? "dark" : color);

// 塗りつぶした多角形を、根元から先への向きに直して読む。
function readArrow(fill: Paint, rim: Paint | undefined): Picture {
  const corners = fill.path.filter((s) => s.op === "moveTo" || s.op === "lineTo").map((s) => s.args as Point);
  const last = corners.at(-1)!;
  const tail: Point = [(corners[0][0] + last[0]) / 2, (corners[0][1] + last[1]) / 2];
  const far = (p: Point) => Math.hypot(p[0] - tail[0], p[1] - tail[1]);
  const tip = corners.reduce((a, b) => (far(b) > far(a) ? b : a));
  const long = far(tip);
  const [ux, uy] = [(tip[0] - tail[0]) / long, (tip[1] - tail[1]) / long];
  const spots = corners.map(([x, y]) => ({ along: (x - tail[0]) * ux + (y - tail[1]) * uy, off: (y - tail[1]) * ux - (x - tail[0]) * uy }));
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const widest = spots.reduce((a, b) => (Math.abs(b.off) > Math.abs(a.off) ? b : a));
  const style = rim?.style;
  return {
    kind: "arrow",
    tail: tail.map(near) as Point,
    tip: tip.map(near) as Point,
    color: fill.style.fillStyle,
    closed: fill.path[0]?.op === "moveTo" && fill.path.at(-1)?.op === "closePath" && fill.path.filter((s) => s.op === "moveTo").length === 1,
    // 軸の両側が同じ形。
    even: spots.every((p) => spots.some((q) => same(p.along, q.along) && same(p.off, -q.off))),
    // いちばん広い所は、根元より太く、先に近い。
    widening: Math.abs(widest.off) > 2 * Math.abs(spots[0].off) && Math.abs(spots[0].off) > 0 && widest.along > long / 2,
    within: spots.every((p) => p.along > -1e-6 && p.along < long + 1e-6),
    shadow: hasShadow(fill.style),
    rim: {
      color: style?.strokeStyle ?? "",
      around: rim?.op === "stroke" && JSON.stringify(rim.path) === JSON.stringify(fill.path) && rim.style.lineWidth > 0,
      round: style?.lineJoin === "round",
      shadow: !!style && hasShadow(style),
      dashed: !!style && hasDashes(style),
    },
  };
}
function readText(strokes: Paint[], fills: Paint[]): Picture {
  const spot = ({ args }: Paint) => ({ text: args[0] as string, x: near(args[1] as number), y: near(args[2] as number) });
  const { style } = fills[0];
  const all = [...strokes, ...fills];
  const edge = strokes[0]?.style;
  return {
    kind: "text",
    lines: fills.map(spot),
    size: near(Number(/([\d.]+)px/.exec(style.font)?.[1])),
    bold: all.every((p) => p.style.font.startsWith("700 ") && p.style.font === style.font && p.style.textBaseline === "alphabetic"),
    color: style.fillStyle,
    outline: edge ? shade(edge.strokeStyle) : "",
    width: edge ? near(edge.lineWidth) : 0,
    round: edge?.lineJoin === "round",
    // 縁取りは、どの行も、同じ所に、塗るより先に付ける。
    under: JSON.stringify(strokes.map(spot)) === JSON.stringify(fills.map(spot)),
    shadow: all.some((p) => hasShadow(p.style)),
    dashed: all.some((p) => hasDashes(p.style)),
  };
}
// 描かれた順の絵の具を、絵ごとにまとめて読む。
function read(paints: Paint[]): Picture[] {
  const out: Picture[] = [];
  for (let i = 0; i < paints.length; ) {
    const paint = paints[i];
    const { op, path, style, args } = paint;
    if (op === "fill" && path.at(-1)?.op === "arc") {
      const rim = paints[i + 1];
      const [x, y, r, start, end] = path.at(-1)!.args;
      const drawn = rim?.op === "stroke" && JSON.stringify(rim.path) === JSON.stringify(path) && rim.style.lineWidth > 0;
      out.push({ kind: "knob", at: [near(x), near(y)], r: near(r), fill: shade(style.fillStyle), rim: drawn ? shade(rim.style.strokeStyle) : "", alone: path.length === 1 && end - start >= Math.PI * 2, shadow: hasShadow(style), dashed: drawn && hasDashes(rim.style) });
      i += drawn ? 2 : 1;
    } else if (op === "fill") {
      const rim = paints[i + 1]?.op === "stroke" ? paints[i + 1] : undefined;
      out.push(readArrow(paint, rim));
      i += rim ? 2 : 1;
    } else if (op === "strokeRect") {
      // 幅や高さが負なら、反対側へ引いた同じ四角になる。
      const [x, y, w, h] = args as number[];
      out.push({ kind: "rect", x: near(Math.min(x, x + w)), y: near(Math.min(y, y + h)), w: near(Math.abs(w)), h: near(Math.abs(h)), color: style.strokeStyle, width: near(style.lineWidth), round: style.lineJoin === "round", shadow: hasShadow(style), dashed: hasDashes(style) });
      i++;
    } else if (op === "strokeText" || op === "fillText") {
      const take = (what: string) => {
        const from = i;
        while (paints[i]?.op === what) i++;
        return paints.slice(from, i);
      };
      const strokes = take("strokeText");
      const fills = take("fillText");
      out.push(fills.length ? readText(strokes, fills) : { kind: "unknown", op });
    } else if (op === "stroke" && path.at(-1)?.op === "rect" && hasDashes(style)) {
      // 白と黒の点線を、互いのすき間に重ねる。
      const [x, y, w, h] = path.at(-1)!.args;
      const pair = paints.slice(i, i + 2).filter((p) => p.op === "stroke" && JSON.stringify(p.path.at(-1)) === JSON.stringify(path.at(-1)) && hasDashes(p.style));
      const [on, off] = style.lineDash;
      out.push({
        kind: "frame", x: near(x), y: near(y), w: near(w), h: near(h),
        colors: pair.map((p) => shade(p.style.strokeStyle)),
        filled: on === off && Math.abs(pair.at(-1)!.style.lineDashOffset - style.lineDashOffset) === on && pair.every((p) => p.style.lineWidth > 0),
        alone: pair.every((p) => p.path.length === 1),
        shadow: pair.some((p) => hasShadow(p.style)),
      });
      i += pair.length;
    } else {
      out.push({ kind: "unknown", op });
      i++;
    }
  }
  return tidy(out);
}

async function pictureDriver(h: History, observe: Observe) {
  await opened(h.zoom, async (screen) => {
    for (const [k, item] of h.items.entries()) {
      press(screen, `color-${item.color + 1}`);
      press(screen, `size-${item.size + 1}`);
      place(screen, item.kind, ...endsOf(h, k), TEXT);
    }
    const n = h.items.length;
    if (h.picked !== null) {
      const at = gripOf(h, h.picked % n);
      screen.moveTo(...at);
      screen.press(...at);
      screen.release(...at);
      flush();
    }
    if (h.over === null) screen.leave();
    else screen.moveTo(...gripOf(h, h.over % n));
    flush();
    await nextFrame();
    observe("screen", read(screen.paints()));
    screen.click(screen.$("#copy")!);
    await screen.idle();
    const [image, ...rest] = screen.output()?.paints ?? [];
    observe("copy", image?.op === "drawImage" ? read(rest) : null);
  });
}

// ── 図形の絵: 法則 ───────────────────────────────────────

const it = (kind: Kind, color = 0, size = 1, back = false): Item => ({ kind, color, size, back });
const constructed = (name: string, enters: string[], start: Partial<History>) => ({ name, enters, build: (g: History): History => ({ ...g, ...start }) });
const PICTURES = [
  constructed("a text after an arrow and a box", ["arrow", "rect", "text", "text after a shadow", "bright text"], { items: [it("arrow"), it("rect", 3, 2), it("text", 1)], picked: null, over: null }),
  constructed("an arrow and a box after a text", ["shadow after a text", "dark text", "drawn backwards"], { items: [it("text", 4, 0), it("arrow", 5, 0, true), it("text", 5, 2), it("rect", 2, 1, true)], picked: null, over: null }),
  constructed("a picked text and another shape's knobs", ["picked shape", "over a shape", "picked text under another shape's knobs"], { items: [it("rect"), it("text"), it("arrow")], picked: 1, over: 2 }),
  constructed("knobs before a picked text", ["picked shape", "over a shape"], { items: [it("arrow", 1), it("text", 1)], picked: 1, over: 0 }),
  constructed("a picked box", ["picked shape", "shrunk"], { zoom: 0.5, items: [it("rect", 1, 2, true), it("text", 0)], picked: 0, over: null }),
];
const PICTURE_STATES = [...new Set(PICTURES.flatMap((c) => c.enters))];

oracleProperty({
  id: "shape picture",
  resolve: (h: History) => h,
  model: simulate,
  driver: pictureDriver,
  timeout: 300_000,
  reached: (h: History) => new Set(simulate(h).states),
  owns: ["src/features/editor/shapes.ts"],
  law: {
    statement:
      "置いた図形は、画面でも、コピーした画像でも、置いた順に、同じ絵になる。矢印は、根元から先へ太くなり、先がとがり、左右が同じ形の、その色の塗り。囲いは、その色の線。どちらも影と丸い角が付く。文字は、太い字で、その色で塗り、黄と白なら黒っぽい縁取りが、ほかの色なら白い縁取りが、下に付く。文字に影はない。ほかの図形や、選んだ印や、つまみが前後に描かれても、絵は変わらない。つまみは白い丸に暗い縁。選んだ文字の囲みは、白と黒を交互に重ねた点線。どちらにも影はない。",
    authority:
      "Decision by togana (GitHub togana), 2026-12-25: 置いた図形の絵（矢印・囲い・文字の形、影、縁取りの色、つまみと選んだ印）は、画面でもコピーでも同じで、ほかの図形や印が前後にあっても変わらない; shapes.ts の outlineOf の説明「明るい色の文字には暗い縁を、暗い色の文字には白い縁を付けて、どんな背景でも読めるようにする」",
    limits: "本物の canvas が描く画素は見ない（塗る・線を引く命令と、そのときの設定を見る）。矢印の太さの割合、影の濃さとぼけ方、つまみの線の太さは決めない。引いている途中の絵は見ない（途中の形は、法則 dragging と drag ends at release が受け持つ）。文字は 2 行まで。",
  },
  histories: { arbitrary: historyArb, states: PICTURE_STATES, measured: STATES.filter((s) => !PICTURE_STATES.includes(s)), runs: 30, fixedSeeds: [1], bases: 1, constructed: PICTURES, fixed: [] },
  check: (_, trace, expected) =>
    differs("screen", "shape picture", valueAt(trace, "screen"), expected.screen, "画面の絵が、置いた図形のとおりでない") ??
    differs("copy", "shape picture", valueAt(trace, "copy"), expected.copy, "コピーした画像の絵が、置いた図形のとおりでない") ??
    pass,
  calibrations: [
    { name: "矢印の影が、次の文字に移る", law: "shape picture", history: { constructed: "a text after an arrow and a box" }, corrupt: corrupt("screen", (v) => v.map((p: Picture) => (p.kind === "text" ? { ...p, shadow: true } : p))) },
    { name: "黄色の文字に、白い縁が付く", law: "shape picture", history: { constructed: "a text after an arrow and a box" }, corrupt: corrupt("copy", (v) => v.map((p: Picture) => (p.kind === "text" ? { ...p, outline: "white" } : p))) },
    { name: "選んだ文字の点線が、囲いに移る", law: "shape picture", history: { constructed: "a picked text and another shape's knobs" }, corrupt: corrupt("screen", (v) => v.map((p: Picture) => (p.kind === "rect" ? { ...p, dashed: true } : p))) },
    { name: "矢印の先がとがらない", law: "shape picture", history: { constructed: "an arrow and a box after a text" }, corrupt: corrupt("screen", (v) => v.map((p: Picture) => (p.kind === "arrow" ? { ...p, widening: false } : p))) },
    { name: "選んだ囲いのつまみが、コピーに入る", law: "shape picture", history: { constructed: "a picked box" }, corrupt: corrupt("copy", (v) => [...v, { kind: "knob" }]) },
  ],
});

// ── つかめる範囲: 並びとモデル ────────────────────────────────

// 画面の px。線や文字のまわりのつかみしろと、つまみをつかめる距離。
const SLACK = 6;
const HOLD = 8;
// つまみの距離は、小さい図形では、大きさのこの割合まで。
const SHARE = 1 / 3;
// was は、置いたときの太さ（文字なら大きさ）。size と違えば、置いたあとに選んで size へ変える。
type Shaped = { kind: Kind; size: number; was: number; zoom: number; turn: number; small: boolean };
type Grabs = "end" | "corner" | "line" | "text" | "nothing";
type Spot = { name: string; at: Point; grabs: Grabs };
const TURNS: Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
// 矢印の長さと、囲いの幅と高さ（画面の px）。
const lengthOf = (h: Shaped) => (h.small ? 12 : 200);
const boxOf = (h: Shaped) => (h.small ? [30, 15] : [200, 120]);
const CENTER: Point = [200, 150];
// 押す所と、離す所。turn は、矢印の向き（右・下・左・上）か、囲いを引く向き（右下・左下・左上・右上）。
function strokeOf(h: Shaped): [Point, Point] {
  const [x, y] = CENTER;
  if (h.kind === "text") return [CENTER, CENTER];
  if (h.kind === "arrow") {
    const [ux, uy] = TURNS[h.turn];
    const half = lengthOf(h) / 2;
    return [[x - ux * half, y - uy * half], [x + ux * half, y + uy * half]];
  }
  const [w, hh] = boxOf(h);
  const [sx, sy] = [h.turn === 0 || h.turn === 3 ? 1 : -1, h.turn < 2 ? 1 : -1];
  return [[x - (sx * w) / 2, y - (sy * hh) / 2], [x + (sx * w) / 2, y + (sy * hh) / 2]];
}

// 図形の線（文字は、文字の行の箱）と端から決まる、マウスを置く所と、そこでつかめるもの。
// どの所も、ちょうど届く所と、その 0.5px 外の組にする。
function spotsOf(h: Shaped): Spot[] {
  const out: Spot[] = [];
  const pair = (name: string, from: Point, [ux, uy]: Point, reach: number, inside: Grabs, outside: Grabs) => {
    for (const [d, grabs] of [[reach, inside], [reach + 0.5, outside]] as const) out.push({ name: `${name} ${d}px`, at: [from[0] + ux * d, from[1] + uy * d], grabs });
  };
  const half = STROKES[h.size] / 2;
  if (h.kind === "arrow") {
    const [tail, tip] = strokeOf(h);
    const [ux, uy] = TURNS[h.turn];
    const hold = Math.min(HOLD, lengthOf(h) * SHARE);
    for (const [name, end, way] of [["根元の後ろ", tail, [-ux, -uy]], ["先の前", tip, [ux, uy]]] as [string, Point, Point][]) {
      pair(name, end, way, hold, "end", hold + 0.5 <= SLACK ? "line" : "nothing");
      if (hold < SLACK) pair(name, end, way, SLACK, "line", "nothing");
    }
    // 先のすぐ斜め前も、6px 以内ならつかめる（先から 5.85px。小さい矢印では、つまみの外）。
    for (const side of [1, -1]) out.push({ name: `先の斜め前 ${side}`, at: [tip[0] + ux * 2 - uy * 5.5 * side, tip[1] + uy * 2 + ux * 5.5 * side], grabs: hold > 5.85 ? "end" : "line" });
    if (!h.small) {
      const middle: Point = [tail[0] + ux * 60, tail[1] + uy * 60];
      pair("軸の右", middle, [-uy, ux], half + SLACK, "line", "nothing");
      pair("軸の左", middle, [uy, -ux], half + SLACK, "line", "nothing");
    }
    return out;
  }
  if (h.kind === "rect") {
    const [w, hh] = boxOf(h);
    const hold = Math.min(HOLD, Math.min(w, hh) * SHARE);
    for (const [ux, uy] of TURNS) {
      const side: Point = [CENTER[0] + (ux * w) / 2, CENTER[1] + (uy * hh) / 2];
      pair(`辺 ${ux},${uy} の外`, side, [ux, uy], half + SLACK, "line", "nothing");
      // 小さい囲いは、中も、どこかの線に届く。
      if (!h.small) pair(`辺 ${ux},${uy} の中`, side, [-ux, -uy], half + SLACK, "line", "nothing");
    }
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const corner: Point = [CENTER[0] + (sx * w) / 2, CENTER[1] + (sy * hh) / 2];
      pair(`角 ${sx},${sy} の横`, corner, [sx, 0], hold, "corner", hold + 0.5 <= half + SLACK ? "line" : "nothing");
    }
    return out;
  }
  // 押した所が、置いたときの 1 行目の縦の中央で、左端。あとで大きさを変えても、上端は動かない。
  // いちばん長い行は 2 文字（1 文字は、文字の大きさの半分の幅）。
  const px = FONTS[h.size];
  const [x, y] = CENTER;
  const top = y - (FONTS[h.was] * LINE) / 2;
  const bottom = top + 2 * px * LINE;
  pair("文字の左", [x, y], [-1, 0], SLACK, "text", "nothing");
  pair("文字の右", [x + px, y], [1, 0], SLACK, "text", "nothing");
  pair("文字の上", [x + 4, top], [0, -1], SLACK, "text", "nothing");
  pair("文字の下", [x + 4, bottom], [0, 1], SLACK, "text", "nothing");
  return out;
}
// 矢じりは、画面に見えている形から測る（形の割合は約束していない）。いちばん広い所と、そこから先までの半ばで、ちょうどと 0.5px 外。
const HEAD = ["矢じりのいちばん広い所", "矢じりの半ば"].flatMap((name) => [{ name: `${name} 6px`, grabs: "line" as Grabs }, { name: `${name} 6.5px`, grabs: "nothing" as Grabs }]);
const hasHead = (h: Shaped) => h.kind === "arrow" && !h.small;
const expectedGrabs = (h: Shaped) => [...spotsOf(h), ...(hasHead(h) ? HEAD : [])].map(({ name, grabs }) => ({ name, grabs }));

const SHAPED: Shaped[] = KINDS.flatMap((kind) =>
  [0, 1, 2].flatMap((size) =>
    [1, 0.5, 0.37].flatMap((zoom) => (kind === "text" ? [0] : [0, 1, 2, 3]).flatMap((turn) => (kind === "text" ? [false] : [false, true]).map((small): Shaped => ({ kind, size, was: size, zoom, turn, small })))),
  ),
).flatMap((h) => (h.kind === "text" ? [h, { ...h, was: (h.size + 1) % 3 }] : [h]));
const shapedName = (h: Shaped) => `${h.kind} size ${h.size} zoom ${h.zoom} turn ${h.turn}${h.small ? " small" : ""}${h.was === h.size ? "" : ` was ${h.was}`}`;
const grabStates = (h: Shaped) => new Set([h.kind, h.small ? "small" : "large", ...(h.was === h.size ? [] : ["resized after placing"]), h.zoom === 0.37 ? "shrunk by an uneven zoom" : h.zoom < 1 ? "shrunk" : "full size", ...expectedGrabs(h).map((s) => `grabs ${s.grabs}`)]);

async function grabDriver(h: Shaped, observe: Observe) {
  await opened(h.zoom, async (screen) => {
    press(screen, `size-${h.was + 1}`);
    place(screen, h.kind, ...strokeOf(h), TEXT);
    if (h.was !== h.size) {
      const on: Point = [CENTER[0] + 3, CENTER[1]];
      screen.moveTo(...on);
      screen.press(...on);
      screen.release(...on);
      flush();
      press(screen, `size-${h.size + 1}`);
      // 選んだままだと、帯に「動かす」が出ない。
      screen.key("Escape");
      flush();
    }
    await nextFrame();
    const seen = () => {
      const hints = screen.hints();
      if (hints.includes("端を動かす")) return "end";
      if (hints.includes("大きさを変える")) return "corner";
      if (!hints.includes("ドラッグ動かす")) return "nothing";
      return hints.includes("打ち直す") ? "text" : "line";
    };
    const spots = spotsOf(h).map(({ name, at }) => ({ name, at }));
    if (hasHead(h)) {
      const [tail, tip] = strokeOf(h);
      const [ux, uy] = TURNS[h.turn];
      const outline = screen.paints().find((p) => p.op === "fill")!;
      const corners = outline.path.flatMap((s) => (s.args.length ? [[s.args[0] * h.zoom, s.args[1] * h.zoom] as Point] : []));
      const off = ([x, y]: Point) => (y - tail[1]) * ux - (x - tail[0]) * uy;
      const widest = corners.reduce((a, b) => (off(b) > off(a) ? b : a));
      const way: Point = [-uy, ux];
      const half: Point = [(widest[0] + tip[0]) / 2, (widest[1] + tip[1]) / 2];
      [widest, half].forEach((from, i) => [SLACK, SLACK + 0.5].forEach((d, j) => spots.push({ name: HEAD[i * 2 + j].name, at: [from[0] + way[0] * d, from[1] + way[1] * d] })));
    }
    const grabs = spots.map(({ name, at }) => {
      screen.moveTo(...at);
      flush();
      return { name, grabs: seen() };
    });
    observe("grabs", grabs);
  });
}
const regrab = (name: string, grabs: Grabs) => corrupt("grabs", (v: { name: string }[]) => v.map((s) => (s.name.startsWith(name) ? { ...s, grabs } : s)));

oracleProperty({
  id: "grab reach",
  resolve: (h: Shaped) => h,
  model: expectedGrabs,
  driver: grabDriver,
  label: shapedName,
  timeout: 300_000,
  reached: grabStates,
  owns: ["src/features/editor/shapes.ts"],
  law: {
    statement:
      "マウスでつかめるのは、見えている線や矢じりから、または文字の行の箱から、画面で 6px ちょうどまで。端や角のつまみは、その中心から画面で 8px ちょうどまで（小さい図形では、矢印の長さや囲いの短いほうの辺の 3 分の 1 まで）で、線より先につかめる。それより外では、何もつかめない。囲いの中も、線から 6px を超えれば何もつかめない。引いた向きや、表示の倍率では変わらない。",
    authority:
      "Decision by togana (GitHub togana), 2026-12-25: 線や文字から画面で 6px ちょうどまで、つまみの中心から 8px ちょうどまで（小さい図形では大きさの 3 分の 1 まで）つかめ、その外ではつかめない; shapes.ts の handleAt の説明「つまみが図形を覆って動かせなくならないよう」; hits の説明「囲いは枠の線だけをつかめる」",
    limits:
      "境目は、線からまっすぐ外へ離れた所だけを見る（矢印の端の斜め外は、6px 以内でつかめることだけを見て、どこまで先かは決めていない）。斜めの矢印の境目は見ない（向きは、上下左右の 4 つ）。矢じりの広さは、画面に見えている形から測る。重なった図形のどれをつかむかは、ここでは見ない。",
  },
  histories: { enumerated: SHAPED, states: ["arrow", "rect", "text", "small", "large", "resized after placing", "shrunk", "shrunk by an uneven zoom", "full size", "grabs end", "grabs corner", "grabs line", "grabs text", "grabs nothing"], measured: [] },
  check: (_, trace, expected) => differs("grabs", "grab reach", valueAt(trace, "grabs"), expected, "つかめる範囲が、約束と違う") ?? pass,
  calibrations: [
    { name: "ちょうど 6px では、軸をつかめない", law: "grab reach", history: { enumerated: "arrow size 1 zoom 1 turn 0" }, corrupt: regrab("軸の右 8.5px", "nothing") },
    { name: "辺の外 6.5px でも、囲いをつかめる", law: "grab reach", history: { enumerated: "rect size 2 zoom 0.5 turn 2" }, corrupt: regrab("辺 1,0 の外 10.5px", "line") },
    { name: "小さい囲いでも、つまみを 8px までつかめる", law: "grab reach", history: { enumerated: "rect size 0 zoom 1 turn 0 small" }, corrupt: regrab("角 -1,-1 の横 5.5px", "corner") },
    { name: "文字を大きくしても、置いたときの幅のままつかめる", law: "grab reach", history: { enumerated: "text size 2 zoom 1 turn 0 was 0" }, corrupt: regrab("文字の右 6px", "nothing") },
    { name: "倍率を半分にすると、文字のつかみしろも半分になる", law: "grab reach", history: { enumerated: "text size 1 zoom 0.5 turn 0" }, corrupt: regrab("文字の左 6px", "nothing") },
  ],
});

// ── 長い文字: 並びとモデル ──────────────────────────────────

// up は、いちばん下の行をつかんで、lines 行ぶん上へ動かすこと。frames 回に分けて動かし、そのたびに描かせる。
// giveUp なら、離す前に esc でやめる。
type LongStep = { t: "hover" } | { t: "pick" } | { t: "color"; i: number } | { t: "size"; i: number } | { t: "up"; lines: number; frames: number; giveUp: boolean };
type Long = { lines: number; steps: LongStep[] };
const longArb: fc.Arbitrary<Long> = fc.record({
  lines: fc.integer({ min: 1, max: 60 }),
  steps: fc.array(
    fc.oneof(
      { weight: 3, arbitrary: fc.record({ t: fc.constant("hover" as const) }) },
      fc.record({ t: fc.constant("pick" as const) }),
      fc.record({ t: fc.constant("color" as const), i: fc.nat(5) }),
      fc.record({ t: fc.constant("size" as const), i: fc.nat(2) }),
      fc.record({ t: fc.constant("up" as const), lines: fc.integer({ min: 1, max: 40 }), frames: fc.integer({ min: 1, max: 4 }), giveUp: fc.boolean() }),
    ),
    { maxLength: 6 },
  ),
});
// 画面の縦（倍率は 1）と、行からはみ出す記号のために描く、画像の外の行の数。
const HIGH = SHOT.height;
const SPARE = 10;
const lineText = (i: number) => `行${String(i).padStart(3, "0")}`;
const LONG_AT: Point = [100, 40];
type Laid = { top: number; px: number; picked: boolean; color: number; size: number };
// 画像の中に見えている行の、いちばん下のもの。そこをつかむ。
const lastSeen = (l: Laid, n: number) => Math.min(n - 1, Math.floor((HIGH - 20 - l.top) / (l.px * LINE)));
function layLong(h: Long) {
  let now: Laid = { top: LONG_AT[1] - (FONTS[1] * LINE) / 2, px: FONTS[1], picked: false, color: 0, size: 1 };
  const states = new Set<string>();
  const after: { drawn: number[]; fresh: boolean; at: Point; to?: Point }[] = [];
  const drawnOf = ({ top, px }: Laid) => {
    const line = px * LINE;
    // 画像に少しでも入っている行の、前後 SPARE 行まで。
    const inside = Array.from({ length: h.lines }, (_, i) => i).map((i) => ({ i, above: -(top + (i + 1) * line), below: top + i * line - HIGH }));
    const drawn = inside.filter(({ above, below }) => above < SPARE * line && below < SPARE * line).map(({ i }) => i);
    if (inside.some(({ above }) => above >= SPARE * line)) states.add("lines far above the image");
    if (inside.some(({ below }) => below >= SPARE * line)) states.add("lines far below the image");
    return drawn;
  };
  const grip = (l: Laid): Point => [LONG_AT[0] + 5, l.top + (lastSeen(l, h.lines) + 0.5) * l.px * LINE];
  after.push({ drawn: drawnOf(now), fresh: true, at: grip(now) });
  for (const step of h.steps) {
    const before = now;
    let to: Point | undefined;
    if (step.t === "pick") now = { ...now, picked: true };
    else if (step.t === "color") now = { ...now, color: now.picked ? step.i : now.color };
    else if (step.t === "size") now = now.picked ? { ...now, size: step.i, px: FONTS[step.i] } : now;
    else if (step.t === "up") {
      const [x, y] = grip(now);
      // つかんだ所は、画像の端から 16px 内側にとどまる。文字を小さくしたあとは、つかむ所がもっと上にあり、下へ動くこともある。
      to = [x, Math.max(y - step.lines * now.px * LINE, 20)];
      const by = to[1] - y;
      const moves = Math.abs(by) >= 3;
      if (!step.giveUp) now = { ...now, top: now.top + (moves ? by : 0), picked: true };
      if (moves && step.frames > 1) states.add(before.picked ? "a picked text dragged frame by frame" : "an unpicked text dragged frame by frame");
      if (moves && step.giveUp) states.add("a drag given up");
    }
    states.add(step.t);
    // 色か大きさが変わったときだけ、測り直してよい。
    const fresh = now.px !== before.px || now.color !== before.color;
    after.push({ drawn: drawnOf(now), fresh, at: grip(before), to });
  }
  if (h.lines > 40) states.add("many lines");
  return { after, states };
}

async function longDriver(h: Long, observe: Observe) {
  const plan = layLong(h);
  await opened(1, async (screen) => {
    press(screen, "tool-text");
    screen.press(...LONG_AT);
    screen.release(...LONG_AT);
    flush();
    screen.write(Array.from({ length: h.lines }, (_, i) => lineText(i)).join("\n"));
    flush();
    // 打っている途中に入力欄のために測ったぶんは数えず、置くところから数える。
    let from = screen.measured().length;
    screen.key("Enter", { code: "Enter" });
    flush();
    const look = async (k: number) => {
      await nextFrame();
      const lines = (op: string) => screen.paints().filter((p) => p.op === op).map((p) => Number(String(p.args[0]).slice(1)));
      const all = screen.measured();
      const counts = new Map<string, number>();
      for (const text of all.slice(from)) if (text.startsWith("行")) counts.set(text, (counts.get(text) ?? 0) + 1);
      from = all.length;
      observe(`step ${k}`, { filled: lines("fillText"), rimmed: lines("strokeText"), measured: Math.max(0, ...counts.values()) });
    };
    // 置いてから、マウスを文字の上で 2 回動かす。
    const wander = ([x, y]: Point) => [0, 3].forEach((d) => (screen.moveTo(x + d, y), flush()));
    wander(plan.after[0].at);
    await look(0);
    for (const [k, step] of h.steps.entries()) {
      const { at, to } = plan.after[k + 1];
      if (step.t === "hover") wander(at);
      else if (step.t === "color") press(screen, `color-${step.i + 1}`);
      else if (step.t === "size") press(screen, `size-${step.i + 1}`);
      else {
        screen.press(...at);
        if (step.t === "up") {
          for (let i = 1; i <= step.frames; i++) {
            screen.moveTo(at[0] + ((to![0] - at[0]) * i) / step.frames, at[1] + ((to![1] - at[1]) * i) / step.frames);
            await nextFrame();
          }
          if (step.giveUp) screen.key("Escape");
        }
        screen.release(...(to ?? at));
        flush();
      }
      await look(k + 1);
    }
  });
}

const up = (lines: number, frames = 1, giveUp = false): LongStep => ({ t: "up", lines, frames, giveUp });
const LONGS = [
  { name: "hovering over many lines", enters: ["hover", "many lines", "lines far below the image"], build: (_: Long): Long => ({ lines: 60, steps: [{ t: "hover" }, { t: "hover" }] }) },
  { name: "a picked text, recolored and resized", enters: ["pick", "color", "size"], build: (_: Long): Long => ({ lines: 5, steps: [{ t: "pick" }, { t: "hover" }, { t: "color", i: 2 }, { t: "hover" }, { t: "size", i: 2 }, { t: "hover" }] }) },
  { name: "pushed far above the image", enters: ["up", "lines far above the image"], build: (_: Long): Long => ({ lines: 60, steps: [up(40), { t: "hover" }, up(14)] }) },
  { name: "shrunk above the image, then pulled back", enters: ["up", "size"], build: (_: Long): Long => ({ lines: 6, steps: [up(12), { t: "size", i: 0 }, { t: "hover" }, up(27)] }) },
  { name: "dragged frame by frame", enters: ["an unpicked text dragged frame by frame", "a picked text dragged frame by frame"], build: (_: Long): Long => ({ lines: 5, steps: [up(2, 4), up(1, 4), { t: "hover" }] }) },
  { name: "picked, then a drag given up", enters: ["pick", "a picked text dragged frame by frame", "a drag given up"], build: (_: Long): Long => ({ lines: 5, steps: [{ t: "pick" }, up(3, 4, true), { t: "hover" }] }) },
];
const LONG_STATES = [...new Set(LONGS.flatMap((c) => c.enters))];
oracleProperty({
  id: "long text stays cheap",
  resolve: (h: Long) => h,
  model: (h: Long) => layLong(h).after.map(({ drawn, fresh }) => ({ drawn, most: fresh ? 1 : 0 })),
  driver: longDriver,
  timeout: 300_000,
  reached: (h: Long) => layLong(h).states,
  owns: ["src/features/editor/shapes.ts"],
  law: {
    statement:
      "置いた文字の幅は、置いたときと、その文字の色・大きさを変えたときに、行ごとに多くても 1 回しか測らない。何コマ引いて動かしても、途中でやめても、マウスを動かしても、選んでも、描き直しても、測り直さない。描くのは、画像に少しでも入っている行と、その上下 10 行まで（行からはみ出す、積み重なる記号のため）で、それより外の行は、塗りも縁取りもしない。",
    authority:
      "Decision by togana (GitHub togana), 2026-12-25: 置いた文字の幅は一度だけ測り、画像の外の行は、はみ出す記号のための 10 行を除いて描かない; Decision by togana (GitHub togana), 2026-12-27: 場所を変えただけでは測り直さない。測ってよいのは、置いたときと、色・大きさを変えたときだけ; shapes.ts の説明「マウスが動くたびに要るので、一度測ったら覚えておく」「積み重なる記号は行からはみ出すので、外の行も OVERHANG 行までは描く」",
    limits: "かかる時間は測らない（測った回数と、描いた行を見る）。打っている途中と、打ち直しの間は見ない。取り消しとやり直しは見ない。行は 60 まで、倍率は 1 だけ。",
  },
  histories: { arbitrary: longArb, states: LONG_STATES, measured: [], runs: 20, fixedSeeds: [1], bases: 1, constructed: LONGS, fixed: [] },
  check: (_, trace, expected) => {
    for (const [k, want] of expected.entries()) {
      const at = `step ${k}`;
      const got = valueAt(trace, at) as { filled: number[]; rimmed: number[]; measured: number } | undefined;
      const law = "long text stays cheap";
      const lines = differs(at, law, got && { filled: got.filled, rimmed: got.rimmed }, { filled: want.drawn, rimmed: want.drawn }, "描いた行が、画像の中と上下 10 行でない");
      if (lines) return lines;
      if (got!.measured > want.most) return differs(at, law, got!.measured, want.most, "同じ行の幅を、測り直した") ?? pass;
    }
    return pass;
  },
  calibrations: [
    { name: "マウスを動かすたびに、幅を測り直す", law: "long text stays cheap", history: { constructed: "hovering over many lines" }, corrupt: corrupt("step 1", (v) => ({ ...v, measured: 2 })) },
    { name: "引いているあいだ、コマごとに幅を測り直す", law: "long text stays cheap", history: { constructed: "dragged frame by frame" }, corrupt: corrupt("step 2", (v) => ({ ...v, measured: 4 })) },
    { name: "離したあとに、幅を 1 回測り直す", law: "long text stays cheap", history: { constructed: "dragged frame by frame" }, corrupt: corrupt("step 1", (v) => ({ ...v, measured: 1 })) },
    { name: "置いたときに、幅を 2 回測る", law: "long text stays cheap", history: { constructed: "dragged frame by frame" }, corrupt: corrupt("step 0", (v) => ({ ...v, measured: 2 })) },
    { name: "画像の外の行も、すべて描く", law: "long text stays cheap", history: { constructed: "hovering over many lines" }, corrupt: corrupt("step 0", (v) => ({ ...v, filled: Array.from({ length: 60 }, (_, i) => i) })) },
    { name: "上へはみ出した行を、10 行ぶん描かない", law: "long text stays cheap", history: { constructed: "pushed far above the image" }, corrupt: corrupt("step 1", (v) => ({ ...v, filled: v.filled.slice(10), rimmed: v.rimmed.slice(10) })) },
  ],
});
