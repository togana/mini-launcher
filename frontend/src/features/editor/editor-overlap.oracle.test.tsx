/*
この oracle は、注釈の画面で図形が重なっているときの約束を受け持つ。ほかの oracle の図形は、どれも重ならない。
受け持つコードは src/features/editor/create-editor.ts#createEditor。

```ts
囲い → 矢印 → 文字の順に、同じ所に重ねて置く
そこにマウスを置く・動かす・色を替える・消す・ダブルクリック   // → いちばん手前（あとから置いた）の文字にだけ効く
文字を消してから、また同じ所                                // → 次に手前の矢印に効く
```

- 手前の図形に効く（front shape）

モデルは、図形を奥から手前への並びで持つ。場所ごとに、そこを通る図形は決めてある。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

// 置く図形。どれも (300, 300) を通る。文字は、離れた所で打ってから動かして重ねる。
const SHAPES = ["box", "wide box", "arrow", "text"] as const;
type Id = (typeof SHAPES)[number];
const DRAWS: Record<Exclude<Id, "text">, { from: [number, number]; to: [number, number] }> = {
  box: { from: [600, 150], to: [300, 450] },
  "wide box": { from: [700, 500], to: [300, 200] },
  arrow: { from: [100, 300], to: [500, 300] },
};
// 触る場所と、そこを通る図形。corner は、box の角（つまみ）で、wide box の線の上でもある。
const PLACES = {
  "all of them": { at: [300, 300], over: ["box", "wide box", "arrow", "text"] },
  "both boxes": { at: [300, 400], over: ["box", "wide box"] },
  corner: { at: [300, 450], over: ["box", "wide box"] },
  "box only": { at: [600, 250], over: ["box"] },
  "wide box only": { at: [700, 350], over: ["wide box"] },
  "arrow only": { at: [180, 300], over: ["arrow"] },
  "text only": { at: [280, 314], over: ["text"] },
  nothing: { at: [450, 560], over: [] },
} satisfies Record<string, { at: [number, number]; over: Id[] }>;
type Place = keyof typeof PLACES;
// point: マウスを置くだけ。move: 動かして、取り消す。recolor: 選んで色を替える。delete: 選んで消す（back なら取り消す）。retype: ダブルクリックして打ち直す（back なら、コピーを送っている最中に。何も起きず、送れずに戻ってくる）。
const ACTIONS = ["point", "move", "recolor", "delete", "retype"] as const;
type Op = { act: (typeof ACTIONS)[number]; place: Place; color: number; back: boolean };
type History = { order: Id[]; ops: Op[] };
const MAX_OPS = 6;
const opArb: fc.Arbitrary<Op> = fc.record({
  act: fc.constantFrom(...ACTIONS),
  place: fc.oneof({ weight: 3, arbitrary: fc.constant("all of them" as Place) }, { weight: 4, arbitrary: fc.constantFrom(...(Object.keys(PLACES) as Place[])) }),
  color: fc.nat(5),
  back: fc.boolean(),
});
const historyArb: fc.Arbitrary<History> = fc.record({
  order: fc.shuffledSubarray([...SHAPES], { minLength: 2 }),
  ops: fc.array(opArb, { minLength: 1, maxLength: MAX_OPS }),
});

// ── モデル ───────────────────────────────────────────────

const COLORS = ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#1b1c1f", "#ffffff"];
const MOVE: [number, number] = [30, 40];
const FIRST_TEXT = "もじもじ";
const retyped = (step: number) => `なおし${step}`;
// 置いた図形。by は、はじめの場所からのずれ。並びは、奥から手前。
type Placed = { id: Id; color: string; by: [number, number]; text?: string };
// front は、そこでつかめる図形。marks は、つまみの丸の場所。
type Step = { grabbable: boolean; retypable: boolean; marks: string[]; picked: boolean; typing: string | null; left: boolean; during: Placed[]; after: Placed[] };
const STATES = ["front of several", "behind is left alone", "front deleted, next one reached", "deleted and restored", "only the text retypes", "corner under a line", "nothing there", "nothing to retype", "retyped while copying"] as const;
// 囲いは四隅、矢印は両端につまみがある。文字にはない。
const MARKS: Record<Id, string[]> = {
  box: ["300,150", "300,450", "600,150", "600,450"],
  "wide box": ["300,200", "300,500", "700,200", "700,500"],
  arrow: ["100,300", "500,300"],
  text: [],
};
const movable = (op: Op) => op.act === "move" && op.place !== "corner";

function simulate(h: History) {
  const states = new Set<string>();
  let board: Placed[] = h.order.map((id) => ({ id, color: COLORS[0], by: [0, 0], ...(id === "text" ? { text: FIRST_TEXT } : {}) }));
  let deleted = false;
  const steps = h.ops.map((op, i): Step => {
    const here = board.filter((s) => (PLACES[op.place].over as Id[]).includes(s.id));
    const front = here.at(-1);
    const swap = (next: Placed | null) => board.flatMap((s) => (s === front ? (next ? [next] : []) : [s]));
    if (!front) states.add("nothing there");
    if (here.length > 1) states.add("front of several");
    if (here.length > 1 && front !== board.at(-1)) states.add("behind is left alone");
    if (deleted && here.length > 0 && op.place === "all of them") states.add("front deleted, next one reached");
    if (op.place === "corner" && here.length > 1 && front!.id === "wide box") states.add("corner under a line");
    const step = { grabbable: !!front, retypable: front?.id === "text", marks: front ? MARKS[front.id] : [], picked: false, typing: null, left: false, during: board, after: board };
    if (!front && op.act === "retype") states.add("nothing to retype");
    if (op.act === "retype" && op.back) {
      if (front?.id === "text") states.add("retyped while copying");
      return step;
    }
    if (!front) return step;
    if (movable(op)) return { ...step, picked: true, during: swap({ ...front, by: MOVE }) };
    if (op.act === "recolor") {
      board = swap({ ...front, color: COLORS[op.color] });
      return { ...step, picked: true, during: board, after: board };
    }
    if (op.act === "delete") {
      const without = swap(null);
      states.add("deleted and restored");
      if (!op.back) {
        board = without;
        deleted = true;
        states.delete("deleted and restored");
      }
      return { ...step, picked: true, during: without, after: board };
    }
    if (op.act === "retype") {
      if (front.id !== "text") return { ...step, picked: true };
      if (here.length > 1) states.add("only the text retypes");
      const typing = front.text!;
      const during = swap(null);
      board = swap({ ...front, text: retyped(i) });
      return { ...step, typing, during, after: board };
    }
    return step;
  });
  return { steps, states: [...states] };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
let token = 600_000;

async function driver(h: History, observe: Observe) {
  vi.useFakeTimers();
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  const { respond } = backend;
  const screen = await openEditor(backend, shot);
  try {
    const tool = (id: string) => {
      screen.click(screen.$(`#tool-${id}`)!);
      flush();
    };
    const key = (name: string, code: string, init: KeyboardEventInit = {}) => {
      screen.key(name, { code, ...init });
      flush();
    };
    const undo = () => key("z", "KeyZ", { metaKey: true });
    const drag = (from: [number, number], to: [number, number]) => {
      screen.drag(from, to);
      flush();
    };
    const frame = async () => {
      await vi.advanceTimersByTimeAsync(40);
      flush();
    };
    const picked = () => screen.hints().includes("選ぶのをやめる");
    const typing = () => screen.hints().includes("入力をやめる");
    const read = (): Placed[] =>
      screen.drawn().map((d): Placed => {
        const by = (x: number, y: number): [number, number] => [Math.round(x), Math.round(y)];
        if (d.kind === "rect") return d.w === 300 ? { id: "box", color: d.color, by: by(d.x - 300, d.y - 150) } : { id: "wide box", color: d.color, by: by(d.x - 300, d.y - 200) };
        if (d.kind === "path") return { id: "arrow", color: d.color, by: by(d.tail[0] - 100, d.tail[1] - 300) };
        if (d.kind === "text") return { id: "text", color: d.color, by: by(d.x - 270, d.y - 309.6), text: d.text };
        throw new Error("画面の canvas に画像が描かれている");
      });

    for (const id of h.order) {
      if (id === "text") {
        tool("text");
        screen.press(100, 520);
        screen.release(100, 520);
        flush();
        screen.write(FIRST_TEXT);
        key("Enter", "Enter");
        drag([110, 520], [280, 300]);
      } else {
        tool(id === "arrow" ? "arrow" : "rect");
        drag(DRAWS[id].from, DRAWS[id].to);
      }
    }
    tool("rect");
    if (picked()) key("Escape", "Escape");
    observe("placed", read());

    for (const [i, op] of h.ops.entries()) {
      const at = PLACES[op.place].at as [number, number];
      // いったん離れてから、そこへ置く。
      screen.moveTo(450, 560);
      flush();
      screen.moveTo(...at);
      await frame();
      const grabbable = screen.hints().includes("ドラッグ");
      const seen: Step = {
        grabbable,
        retypable: screen.hints().includes("ダブルクリック"),
        marks: screen.marks().map((m) => `${Math.round(m.x)},${Math.round(m.y)}`).sort(),
        picked: false,
        typing: null,
        left: false,
        during: [],
        after: [],
      };
      const click = () => {
        screen.press(...at);
        screen.release(...at);
        flush();
      };
      const copying = op.act === "retype" && op.back;
      let fail = () => {};
      if (copying) {
        backend.respond = () => new Promise<Response>((resolve) => (fail = () => resolve(new Response("だめ", { status: 500 }))));
        screen.key("Enter", { code: "Enter" });
        await frame();
      }
      // 何もない所では、押さない（押してすぐ離しただけでは、何も置かれない）。
      if (grabbable && movable(op)) drag(at, [at[0] + MOVE[0], at[1] + MOVE[1]]);
      else if (grabbable && (op.act === "recolor" || op.act === "delete")) click();
      else if (op.act === "retype") {
        // 本物のダブルクリックは、2 回押してから届く。
        click();
        click();
        screen.dblclick(...at);
        flush();
      }
      seen.picked = picked();
      if (seen.picked && op.act === "recolor") key(String(op.color + 1), `Digit${op.color + 1}`);
      if (seen.picked && op.act === "delete") key("Backspace", "Backspace");
      seen.typing = typing() ? screen.input().value : null;
      seen.during = read();
      if (seen.typing !== null) {
        screen.write(retyped(i));
        key("Enter", "Enter");
        seen.left = picked();
      }
      if (copying) {
        fail();
        // 送れなかった理由が出て、消えるまで待つ。
        await vi.advanceTimersByTimeAsync(20_000);
        flush();
      }
      if (seen.picked && (movable(op) || (op.act === "delete" && op.back))) undo();
      if (picked()) key("Escape", "Escape");
      seen.after = read();
      observe(`step ${i + 1}`, seen);
    }
    observe("error", "");
  } catch (reason) {
    // 操作の途中で画面が落ちたことも、起きたこととして残す。
    observe("error", String(reason));
  } finally {
    backend.respond = respond;
    screen.dispose();
    vi.useRealTimers();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => object) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: { ...(o.value as object), ...change(o.value) } } : o));
const op = (act: Op["act"], place: Place = "all of them", more: Partial<Op> = {}): Op => ({ act, place, color: 3, back: false, ...more });
const constructed = (name: string, enters: string[], order: Id[], prefix: Op[]) => ({
  name,
  enters,
  build: (g: History): History => ({ order, ops: [...prefix, ...g.ops].slice(0, MAX_OPS) }),
});
const LIST = [
  constructed("an arrow over a box", ["front of several"], ["box", "arrow", "wide box"], [op("move"), op("recolor", "both boxes"), op("move", "box only"), op("recolor", "arrow only"), op("delete"), op("recolor")]),
  constructed("one by one", ["front deleted, next one reached"], ["wide box", "text", "box", "arrow"], [op("delete"), op("delete"), op("retype"), op("delete"), op("recolor")]),
  constructed("retyping under others", ["only the text retypes"], ["arrow", "box", "text"], [op("retype"), op("retype", "text only"), op("retype", "arrow only")]),
  constructed("restored", ["behind is left alone"], ["box", "wide box", "arrow"], [op("delete", "both boxes", { back: true }), op("point", "both boxes"), op("recolor", "both boxes")]),
  constructed("a corner under a line", ["corner under a line"], ["box", "wide box"], [op("point", "corner"), op("recolor", "corner")]),
  constructed("nothing there", ["nothing there", "nothing to retype"], ["text", "arrow"], [op("delete", "nothing"), op("retype", "nothing"), op("recolor", "both boxes")]),
  constructed("while copying", ["retyped while copying"], ["box", "text"], [op("retype", "all of them", { back: true }), op("retype")]),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];

oracleProperty({
  id: "front shape",
  resolve: (h: History) => h,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (h: History) => new Set(simulate(h).states),
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "図形が重なっている所では、つまみと案内を出すのも、動かすのも、選んで色を替えるのも、消すのも、ダブルクリックで打ち直すのも、いちばん手前（いちばんあとに置いた）の図形だけ。奥の図形は、つまみの真上でも変わらない。打ち直せるのは、手前が文字のときだけで、コピーを送っている最中や、何もない所では、ダブルクリックしても何も起きない。打ち直したあとは、選ばれていない。何をしても、取り消しても、残った図形の重なりの順は変わらない。手前の図形を消せば、次に手前の図形に効く。",
    authority:
      "editor.test.tsx「重なっている所では、あとから描いたほうをつかむ。描いた順（重なりの上下）は変えない」「⌫ と Delete で、選んだ図形を消す。取り消せば、元の重なりの順で戻る」「ほかの図形の上のダブルクリックや、送っている最中のダブルクリックでは、打ち直さない」; create-editor.ts の grabAt の説明「重なっていれば、手前のもの。図形ごとに、つまみを先に見る」と replace の説明「重なりの上下は変えない」",
    limits: "等倍の画像だけ。重ねるのは決まった 4 つの図形で、触るのは決まった 8 か所。どこまで近ければ図形の上かは問わない。囲いの中は「上」に数えない。",
  },
  histories: { arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 30, fixedSeeds: [1], bases: 1, constructed: LIST, fixed: [] },
  check: (h, trace, expected) => {
    const law = "front shape";
    const failed = differs("error", law, valueAt(trace, "error"), "", "操作の途中で、画面が落ちた");
    if (failed) return failed;
    const placed = differs("placed", law, (valueAt(trace, "placed") as Placed[]).map((s) => s.id), h.order, "置いた順に重なっていない");
    if (placed) return placed;
    for (const [i, want] of expected.steps.entries()) {
      const verdict = differs(`step ${i + 1}`, law, valueAt(trace, `step ${i + 1}`), want, "手前の図形だけに効いていないか、重なりの順が変わった");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "奥の図形が動く", law: "front shape", history: { constructed: "a corner under a line" }, corrupt: corrupt("step 2", (v) => ({ after: v.after.map((s: Placed, i: number) => ({ ...s, color: COLORS[i === 0 ? 3 : 0] })) })) },
    { name: "色を替えた図形が、いちばん手前に出る", law: "front shape", history: { constructed: "an arrow over a box" }, corrupt: corrupt("step 4", (v) => ({ after: [...v.after.filter((s: Placed) => s.id !== "arrow"), ...v.after.filter((s: Placed) => s.id === "arrow")] })) },
    { name: "手前が囲いなのに、奥の文字を打ち直す", law: "front shape", history: { constructed: "one by one" }, corrupt: corrupt("step 1", () => ({ typing: FIRST_TEXT })) },
    { name: "送っている最中に、打ち直せる", law: "front shape", history: { constructed: "while copying" }, corrupt: corrupt("step 1", () => ({ typing: FIRST_TEXT })) },
    { name: "取り消しても、消した図形がいちばん手前に戻る", law: "front shape", history: { constructed: "restored" }, corrupt: corrupt("step 1", (v) => ({ after: [v.after[0], v.after[2], v.after[1]] })) },
  ],
});
