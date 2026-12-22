/*
この oracle は、注釈の画面で文字を打っているあいだの入力欄の約束を受け持つ。打ち終えたあとの取り消しや、ほかの図形との関係は
editor.oracle.test.tsx が受け持つ。受け持つコードは src/features/editor/create-editor.ts#createEditor と editor.tsx#Editor。

```ts
T → 押す → 「ab」           // → 入力欄は、いちばん長い行の幅＋1文字ぶん、高さは行の数だけ
⇧↵                         // → 行が増え、入力欄も1行ぶん高くなる
変換中の ↵ / esc            // → 何も起きない（IME に任せる）
帯やキャンバスを押す         // → 入力欄からフォーカスが外れない
置いた文字をダブルクリック   // → その文字が全部選ばれた入力欄が、同じ場所に、同じ大きさで出る
```

- 入力欄の大きさと縁（input fits）: 打っているどの時点でも、入力欄は打った文字がちょうど入る大きさで、置いたときと同じ縁の色が付く。
- 打つ手を止めない（typing keeps going）: 確定（↵）かやめる（esc）までは、打っている文字もフォーカスもそのまま残る。
  確定すると、入力欄に見えていた場所に、行ごとにそのまま置かれる。やめると、打つ前に戻る。

モデルが持つのは、打っている文字・画面での文字の大きさ・色・押した場所だけ。文字の幅は、テスト用の canvas と同じく
1文字を文字の大きさの半分とする。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { differs, oracleProperty, pass, type Observation, type Verdict } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor, type EditorScreen } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

const TEXTS = ["ab", "x", "あいう", "ab\nabcdef", "abcd\na\nab", "ab  ", " ", ""];
type Op =
  | { t: "write"; text: number }
  | { t: "newline" | "grow" | "shrink" | "imeEnter" | "imeEsc" | "oldImeEnter" | "oldImeEsc" | "pressBar" | "pressHints" | "pressInput" | "menuCopy" }
  | { t: "color" | "size"; to: number };
// from は、打ち直す文字とその色・大きさ（新しく打つなら null）。gaveUp なら、打ち始める前に、別の所で別の文字を打ってやめておく。
// color・size は、打ち始めるときに帯で選んでいるもの。
type History = { zoom: number; gaveUp: boolean; from: { text: number; color: number; size: number } | null; color: number; size: number; ops: Op[]; end: "enter" | "esc" };
const PLAIN = ["newline", "grow", "shrink", "imeEnter", "imeEsc", "oldImeEnter", "oldImeEsc", "pressBar", "pressHints", "pressInput", "menuCopy"] as const;
const MAX_OPS = 10;
const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ t: fc.constant("write" as const), text: fc.nat(TEXTS.length - 1) }),
  fc.record({ t: fc.constantFrom(...PLAIN) }),
  fc.record({ t: fc.constant("color" as const), to: fc.nat(5) }),
  fc.record({ t: fc.constant("size" as const), to: fc.nat(2) }),
);
// 置いてあるのは、空でない文字（0〜4 番目）。
const fromArb = fc.record({ text: fc.nat(4), color: fc.nat(5), size: fc.nat(2) });
const historyArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(1, 0.5),
  gaveUp: fc.boolean(),
  from: fc.option(fromArb),
  color: fc.nat(5),
  size: fc.nat(2),
  ops: fc.array(opArb, { minLength: 1, maxLength: MAX_OPS }),
  end: fc.constantFrom("enter" as const, "esc" as const),
});

// ── モデル ───────────────────────────────────────────────

// 帯の大きさ（小・中・大）と、⌘+ / ⌘− の段（画面の px）。
const SIZES = [16, 24, 36];
const STEPS = [12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 56, 64, 72, 96];
const LINE = 1.3;
// 明るい色（黄と白）の文字には暗い縁、ほかには白い縁。
const BRIGHT = [1, 5];
const AT = { x: 200, y: 300 };
const STATES = ["new text", "retype", "after giving up", "several lines", "largest", "smallest", "composing", "focus kept", "committed", "committed blank", "cancelled"] as const;

type Style = { px: number; color: number };
type Line = { text: string; x: number; y: number; px: number; color: number };
type Box = { width: number; height: number; px: number; color: number; edge: "dark" | "white"; reach: number };
type Now = { text: string; box: Box };
type Expected = { start: Now; steps: Now[]; end: Line[]; states: string[] };

const boxOf = (text: string, { px, color }: Style): Box => {
  const lines = text.split("\n");
  return {
    width: (Math.max(...lines.map((l) => [...l].length)) * px) / 2 + px,
    height: lines.length * px * LINE,
    px,
    color,
    edge: BRIGHT.includes(color) ? "dark" : "white",
    reach: px * 0.14,
  };
};
// 置いた文字の行（空の行は見えない）。top は1行目の上端。文字は行の中央に出る（canvas の代わりは、上に 0.9、下に 0.1）。
const linesOf = (text: string, { px, color }: Style, top: number, zoom: number): Line[] =>
  text
    .replace(/\s+$/, "")
    .split("\n")
    .flatMap((l, i) => (l.trim() ? [{ text: l, x: AT.x, y: top + ((i * LINE + 0.15 + 0.9) * px) / zoom, px, color }] : []));

function simulate(h: History): Expected {
  const states: string[] = [h.from ? "retype" : "new text", ...(h.gaveUp ? ["after giving up"] : [])];
  const before = h.from && { text: TEXTS[h.from.text], style: { px: SIZES[h.from.size], color: h.from.color } };
  let text = before ? before.text.replace(/\s+$/, "") : "";
  let style: Style = before ? before.style : { px: SIZES[h.size], color: h.color };
  // 新しく打つときは押した場所が1行目の中央、打ち直すときは置いてあった上端のまま。
  const topOf = (px: number) => AT.y - (px * LINE) / 2 / h.zoom;
  const fixed = before && topOf(before.style.px);
  const now = (): Now => ({ text, box: boxOf(text, style) });
  const start = now();
  const steps = h.ops.map((op): Now => {
    if (op.t === "write") text = TEXTS[op.text];
    else if (op.t === "newline") text += "\n";
    else if (op.t === "color") style = { ...style, color: op.to };
    else if (op.t === "size") style = { ...style, px: SIZES[op.to] };
    else if (op.t === "grow" || op.t === "shrink") {
      const i = STEPS.indexOf(style.px) + (op.t === "grow" ? 1 : -1);
      if (i < 0) states.push("smallest");
      else if (i >= STEPS.length) states.push("largest");
      else style = { ...style, px: STEPS[i] };
    } else states.push(op.t.toLowerCase().includes("ime") ? "composing" : "focus kept");
    if (text.includes("\n")) states.push("several lines");
    return now();
  });
  if (h.end === "esc") {
    states.push("cancelled");
    return { start, steps, states, end: before ? linesOf(before.text, before.style, topOf(before.style.px), h.zoom) : [] };
  }
  states.push(text.trim() ? "committed" : "committed blank");
  return { start, steps, states, end: linesOf(text, style, fixed ?? topOf(style.px), h.zoom) };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
let token = 200_000;
const near = (n: number) => Math.round(n * 1000) / 1000;
const rounded = <T,>(value: T): T => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === "number" ? near(v) : v)));
const PALETTE = ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#1b1c1f", "#ffffff"];
const colorIndex = (color: string) => {
  const m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color);
  return PALETTE.indexOf(m ? "#" + m.slice(1).map((n) => Number(n).toString(16).padStart(2, "0")).join("") : color);
};

function read(screen: EditorScreen, start = false) {
  const input = screen.input();
  const { style } = input;
  const shadow = style.textShadow;
  const dark = shadow.includes("rgba(0, 0, 0, 0.75)");
  const white = /#ffffff|rgb\(255, 255, 255\)/.test(shadow);
  // 縁は、文字のまわりの8方向に置いた影。
  const offsets = [...shadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px 0/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const sides = new Set(offsets.map(([x, y]) => `${Math.sign(x)},${Math.sign(y)}`));
  return rounded({
    text: input.value,
    box: {
      width: parseFloat(style.width),
      height: parseFloat(style.height),
      px: Number(/(\d+(?:\.\d+)?)px/.exec(style.font)?.[1]),
      color: colorIndex(style.color),
      edge: dark && !white ? "dark" : white && !dark ? "white" : "none",
      reach: Math.max(0, ...offsets.flat().map(Math.abs)),
    },
    sides: sides.size,
    typing: style.left !== "",
    focused: document.activeElement === input,
    ...(start ? { selected: [input.selectionStart, input.selectionEnd] } : {}),
  });
}

async function driver(h: History, observe: Observe) {
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  const postsFrom = backend.posts.length;
  const screen = await openEditor(backend, shot);
  try {
    screen.display.zoom = h.zoom;
    const at: [number, number] = [AT.x * h.zoom, AT.y * h.zoom];
    const pick = (id: string) => {
      screen.click(screen.$("#" + id)!);
      flush();
    };
    const type = (at: [number, number]) => {
      screen.key("t", { code: "KeyT" });
      flush();
      screen.press(...at);
      screen.release(...at);
      flush();
    };
    const write = (text: string) => {
      screen.write(text);
      flush();
    };
    if (h.from) {
      pick(`color-${h.from.color + 1}`);
      pick(`size-${h.from.size + 1}`);
      type(at);
      write(TEXTS[h.from.text]);
      screen.key("Enter", { code: "Enter" });
      flush();
    }
    if (h.gaveUp) {
      type([600 * h.zoom, 100 * h.zoom]);
      write("やめる文字\n\n\n");
      screen.key("Escape", { code: "Escape" });
      flush();
    }
    pick(`color-${h.color + 1}`);
    pick(`size-${h.size + 1}`);
    if (h.from) screen.dblclick(at[0] + 2, at[1]);
    else type(at);
    flush();
    observe("start", read(screen, true));
    for (const [i, op] of h.ops.entries()) {
      let prevented: boolean | null = null;
      const press = (el: Element) => {
        const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
        el.dispatchEvent(event);
        prevented = event.defaultPrevented;
      };
      if (op.t === "write") write(TEXTS[op.text]);
      else if (op.t === "newline") {
        const event = screen.key("Enter", { code: "Enter", shiftKey: true });
        // 止められなければ、ブラウザが改行を入れる。
        if (!event.defaultPrevented) write(screen.input().value + "\n");
      } else if (op.t === "color") pick(`color-${op.to + 1}`);
      else if (op.t === "size") pick(`size-${op.to + 1}`);
      else if (op.t === "grow") screen.key("=", { code: "Equal", metaKey: true });
      else if (op.t === "shrink") screen.key("-", { code: "Minus", metaKey: true });
      else if (op.t === "imeEnter") prevented = screen.key("Enter", { isComposing: true }).defaultPrevented;
      else if (op.t === "imeEsc") prevented = screen.key("Escape", { isComposing: true }).defaultPrevented;
      else if (op.t === "oldImeEnter") prevented = screen.key("Enter", { keyCode: 229 }).defaultPrevented;
      else if (op.t === "oldImeEsc") prevented = screen.key("Escape", { keyCode: 229 }).defaultPrevented;
      else if (op.t === "pressBar") press(screen.$("#tool-rect")!);
      else if (op.t === "pressHints") press(screen.$("#hints")!);
      else if (op.t === "pressInput") press(screen.input());
      else {
        const event = new Event("copy", { bubbles: true, cancelable: true });
        document.dispatchEvent(event);
        prevented = event.defaultPrevented;
      }
      flush();
      observe(`step ${i + 1}`, { ...read(screen), prevented });
    }
    screen.key(h.end === "enter" ? "Enter" : "Escape", { code: h.end === "enter" ? "Enter" : "Escape" });
    flush();
    const lines = screen.drawn().flatMap((d) => (d.kind === "text" && d.text.trim() ? [{ text: d.text, x: d.x, y: d.y, px: d.size * h.zoom, color: colorIndex(d.color) }] : []));
    observe("end", rounded({ lines, typing: screen.input().style.left !== "", closed: backend.argsOf("EditorClose").some(([t]) => t === token), sent: backend.posts.length - postsFrom }));
  } finally {
    screen.dispose();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value as Record<string, unknown> | undefined;
const corrupt = (checkpoint: string, change: (value: any) => object) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: { ...(o.value as object), ...change(o.value) } } : o));
const base: History = { zoom: 1, gaveUp: false, from: null, color: 0, size: 1, ops: [], end: "enter" };
// 決まった始まりのあとに、生成された操作を続ける。last があれば、それで終える（続いた操作が文字を空にしても、置く文字があるように）。
const prefixed = (name: string, enters: string[], start: Partial<History>, prefix: Op[], last: Op[] = []) => ({
  name,
  enters,
  build: (g: History): History => ({ ...g, ...start, ops: [...[...prefix, ...g.ops].slice(0, MAX_OPS - last.length), ...last] }),
});
const many = (t: "grow" | "shrink", n: number): Op[] => Array.from({ length: n }, () => ({ t }));
const write = (text: string): Op => ({ t: "write", text: TEXTS.indexOf(text) });
const OLD = { text: TEXTS.indexOf("ab\nabcdef"), color: 1, size: 2 };
const COMMON = {
  resolve: (h: History) => h,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (h: History) => new Set(simulate(h).states),
};
const histories = (constructed: ReturnType<typeof prefixed>[], fixed: { name: string; history: History }[] = []) => {
  const states = [...new Set(constructed.flatMap((c) => c.enters))];
  return { arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 20, fixedSeeds: [1], bases: 1, constructed, fixed };
};
const moments = (expected: Expected): [string, Now][] => [["start", expected.start], ...expected.steps.map((s, i): [string, Now] => [`step ${i + 1}`, s])];

oracleProperty({
  ...COMMON,
  id: "input fits",
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "新しく打つときも打ち直すときも、打っているどの時点でも、入力欄の幅は、いちばん長い行の幅に1文字ぶんの余白を足したもの、高さは行の数だけある。文字の大きさや色を途中で替えても、行を増やしても、すぐに合う。文字のまわりの8方向には、置いたときと同じ太さ（文字の大きさの 0.14 倍）の縁が出て、明るい色（黄・白）には暗い縁、ほかの色には白い縁が付く。",
    authority:
      "editor.test.tsx「入力欄は、打った文字の幅と行数に合わせて広がる」「色は確定したときに選んでいるもの。明るい色の文字には暗い縁、ほかには白い縁を付ける」「縮めて出している画像でも…」（大きさを替えると入力欄もその大きさになる）; editor.tsx の outline の説明「確定すると canvas が線で縁を描くので、ここでは影を8方向に置いて似せる」; shapes.ts の OUTLINE",
    limits: "本物のフォントでの幅は見ない（文字の幅は、テスト用の canvas の決めごと）。画像の端からはみ出すほど長い文字は見ない。",
  },
  histories: histories(
    [
      prefixed("several lines", ["new text", "several lines"], { from: null }, [write("ab\nabcdef"), { t: "newline" }]),
      prefixed("a retyped text", ["retype"], { from: OLD, color: 0, size: 0 }, [{ t: "color", to: 0 }, { t: "size", to: 0 }]),
      prefixed("a new text after giving up", ["after giving up"], { gaveUp: true, from: null }, []),
      prefixed("a retyped text after giving up", ["after giving up", "retype"], { gaveUp: true, from: OLD }, []),
      prefixed("the largest", ["largest"], { from: null, size: 2 }, [write("ab"), ...many("grow", 8)]),
      prefixed("the smallest", ["smallest"], { from: null, size: 0 }, [write("ab"), ...many("shrink", 4)]),
    ],
    [{ name: "half zoom", history: { ...base, zoom: 0.5, from: OLD, ops: [write("abcd\na\nab"), { t: "size", to: 1 }] } }],
  ),
  check: (_, trace, expected): Verdict => {
    for (const [at, want] of moments(expected)) {
      const got = valueAt(trace, at);
      const verdict = differs(at, "input fits", { box: got?.box, sides: got?.sides }, rounded({ box: want.box, sides: 8 }), "入力欄が、打った文字に合っていない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "行を増やしても、入力欄が1行の高さのまま", law: "input fits", history: { constructed: "several lines" }, corrupt: corrupt("step 1", (v) => ({ box: { ...v.box, height: v.box.px * LINE } })) },
    { name: "打ち直し始めたとき、入力欄の幅が空のときのまま", law: "input fits", history: { constructed: "a retyped text" }, corrupt: corrupt("start", (v) => ({ box: { ...v.box, width: v.box.px } })) },
    { name: "新しく打ち始めたとき、前にやめた文字の大きさの入力欄が出る", law: "input fits", history: { constructed: "a new text after giving up" }, corrupt: corrupt("start", (v) => ({ box: { ...v.box, height: v.box.height * 4 } })) },
    { name: "色を黄から赤に替えても、暗い縁のまま", law: "input fits", history: { constructed: "a retyped text" }, corrupt: corrupt("step 1", (v) => ({ box: { ...v.box, edge: "dark" } })) },
  ],
});

oracleProperty({
  ...COMMON,
  id: "typing keeps going",
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "打ち始めると、入力欄にフォーカスがあり、新しく打つなら空、打ち直すなら置いてあった文字が全部選ばれている。そのあと ↵ か esc を押すまでは、変換中の ↵ と esc、⇧↵、色や大きさの変更、帯や案内を押すこと、メニューのコピーのどれがあっても、打っている文字とフォーカスは残り、確定も、コピーも、閉じることもしない。↵ で確定すると、末尾の空白を除いた文字が、行ごとに、入力欄に見えていた場所・大きさ・色で置かれる（空なら何も置かず、打ち直していた文字は消える）。esc でやめると、打つ前に戻る。",
    authority:
      "editor.test.tsx「テキストの道具で押すと、そこに入力欄が出て、打てるようになる」「置いたテキストをダブルクリックすると、入力欄に戻って打ち直せる」（全部を選んでおく）「日本語入力の変換中は、↵ と esc を IME に任せる」「入力欄のほかを押しても、入力欄からフォーカスを外させない」「esc は入力をやめるだけで、閉じない。打った文字は残さない」「空白だけなら、確定しても何も入れない」; docs/usage.md「↵ で確定、⇧↵ で改行」; 打っている途中のメニューのコピーを入力欄に任せるのは、create-editor.ts のとおり",
    limits: "ブラウザがフォーカスを移すかどうかは、押したことを止めたか（preventDefault）で見る。⇧↵ の改行は、ブラウザの代わりにドライバーが入れる。変換中の文字の見た目は見ない。",
  },
  histories: histories([
    prefixed("a new text", ["new text", "committed", "several lines"], { from: null, end: "enter" }, [write("ab\nabcdef"), { t: "newline" }, write("abcd\na\nab")], [write("abcd\na\nab")]),
    prefixed("a retyped text", ["retype", "cancelled"], { from: OLD, color: 0, size: 0, end: "esc" }, [write("x")]),
    prefixed("composing", ["composing"], { end: "enter" }, [write("あいう"), { t: "imeEnter" }, { t: "imeEsc" }, { t: "oldImeEnter" }, { t: "oldImeEsc" }]),
    prefixed("pressing elsewhere", ["focus kept"], {}, [write("ab"), { t: "pressBar" }, { t: "pressHints" }, { t: "pressInput" }, { t: "menuCopy" }]),
    prefixed("resized, then committed", ["committed"], { from: null, end: "enter" }, [write("ab"), { t: "size", to: 2 }, { t: "grow" }], [write("ab")]),
  ], [
    { name: "retyped to blank", history: { ...base, from: OLD, ops: [write(" ")] } },
    { name: "retyped at half zoom", history: { ...base, zoom: 0.5, from: OLD, ops: [write("abcd\na\nab"), { t: "size", to: 0 }] } },
  ]),
  check: (h, trace, expected): Verdict => {
    const begin = expected.start.text;
    const start = valueAt(trace, "start");
    const first = differs("start", "typing keeps going", { text: start?.text, typing: start?.typing, focused: start?.focused, selected: start?.selected }, { text: begin, typing: true, focused: true, selected: [0, begin.length] }, "打ち始めの入力欄が違う");
    if (first) return first;
    for (const [i, want] of expected.steps.entries()) {
      const { t } = h.ops[i];
      const at = `step ${i + 1}`;
      const got = valueAt(trace, at);
      // 帯や案内を押したことは止め（フォーカスを移させない）、入力欄を押したこと・変換中のキー・メニューのコピーは止めない。
      const prevented = t === "pressBar" || t === "pressHints" ? true : t === "pressInput" || t === "menuCopy" || t.toLowerCase().includes("ime") ? false : null;
      const verdict = differs(at, "typing keeps going", { text: got?.text, typing: got?.typing, focused: got?.focused, prevented: got?.prevented }, { text: want.text, typing: true, focused: true, prevented }, "打っている途中なのに、文字かフォーカスが変わった");
      if (verdict) return verdict;
    }
    return differs("end", "typing keeps going", valueAt(trace, "end"), rounded({ lines: expected.end, typing: false, closed: false, sent: 0 }), "打ち終えたあとの文字が、入力欄に見えていたとおりでない") ?? pass;
  },
  calibrations: [
    { name: "変換中の ↵ で確定してしまう", law: "typing keeps going", history: { constructed: "composing" }, corrupt: corrupt("step 2", () => ({ typing: false, prevented: true })) },
    { name: "帯を押すと、フォーカスが外れる", law: "typing keeps going", history: { constructed: "pressing elsewhere" }, corrupt: corrupt("step 2", () => ({ prevented: false })) },
    { name: "打ち直し始めても、文字が選ばれていない", law: "typing keeps going", history: { constructed: "a retyped text" }, corrupt: corrupt("start", () => ({ selected: [9, 9] })) },
    { name: "2行目が、入力欄に見えていた場所より 1px 下に置かれる", law: "typing keeps going", history: { fixed: "retyped at half zoom" }, corrupt: corrupt("end", (v) => ({ lines: v.lines.map((l: Line, i: number) => (i === 1 ? { ...l, y: l.y + 1 } : l)) })) },
    { name: "空にして確定しても、打ち直していた文字が残る", law: "typing keeps going", history: { fixed: "retyped to blank" }, corrupt: corrupt("end", () => ({ lines: [{ text: "ab", x: 200, y: 300, px: 36, color: 1 }] })) },
  ],
});
