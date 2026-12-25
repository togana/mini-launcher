/*
この oracle は、注釈の画面で図形を引いている・動かしている途中に、その操作が打ち切られたときの約束を受け持つ。
最後まで引いたときの約束は editor.oracle.test.tsx が受け持つ。受け持つコードは src/features/editor/create-editor.ts#createEditor
と editor.tsx#Editor（pointercancel を受け取る所）。

```ts
押す → 引く → OS がポインタを取り上げる（pointercancel）→ 動かす → 離す
// → 引いていた形は消え、動かしていた図形は元の場所に戻る。取り消しの履歴も変わらず、そのあと動かしても離しても何も起きない
```

- 打ち切られたら元のまま（interrupted drag）

押した時点で起きたこと（打っていた文字の確定、選んでいた図形を選ぶのをやめること）は、打ち切られても戻らない。
モデルは、置いてある図形の一覧をそのまま持つだけで、引いた先は知らない。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { isDeepStrictEqual } from "node:util";
import { vi } from "vitest";
import { differs, oracleProperty, pass, violation, type Observation } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

// つかむ場所（画像のピクセル）。draw は図形のない所から新しく引く。move は図形ごと、shape はつまみ。
const GRABS = {
  "draw rect": [350, 350],
  "draw arrow": [350, 350],
  "move rect": [100, 150],
  "move arrow": [525, 150],
  "shape rect": [300, 200],
  "shape arrow": [600, 200],
} as const;
type Grab = keyof typeof GRABS;
// 引いた先。どれも、置いた図形から離れている。NEAR は、つかんだ所からほとんど動かさないこと。
const FAR: [number, number][] = [[420, 420], [500, 300], [380, 520], [200, 330]];
const NEAR = -1;
const STRAYS = ["move", "release", "leave"] as const;
// picked は、先に選んでおく図形。undone は、やり直せるものがあること。typing は、文字を打っている途中で押すこと。
// moves は引いた先（FAR の番号か NEAR）、framed は、打ち切る前に描き直しが終わっていること。
type History = {
  zoom: number; picked: 0 | 1 | null; undone: boolean; typing: boolean; grab: Grab; moves: number[]; framed: boolean;
  by: "cancel" | "esc"; strays: (typeof STRAYS)[number][];
};
const historyArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(1, 0.5),
  picked: fc.constantFrom(null, 0 as const, 1 as const),
  undone: fc.boolean(),
  typing: fc.boolean(),
  grab: fc.constantFrom(...(Object.keys(GRABS) as Grab[])),
  moves: fc.array(fc.integer({ min: NEAR, max: FAR.length - 1 }), { maxLength: 4 }),
  framed: fc.boolean(),
  by: fc.constantFrom("cancel" as const, "cancel" as const, "esc" as const),
  strays: fc.array(fc.constantFrom(...STRAYS), { maxLength: 4 }),
});

// ── モデル ───────────────────────────────────────────────

const RED = "#ff3b30";
const STROKE = 5;
type Item = { kind: "rect"; x: number; y: number; w: number; h: number; color: string; width: number } | { kind: "arrow"; tail: number[]; tip: number[]; color: string } | { kind: "text"; text: string };
// selected は図形を選んでいるか、grabbable は「ドラッグ」の案内が出ているか、closed は閉じたか。
type Seen = { drawn: Item[]; undo: boolean; redo: boolean; selected: boolean; grabbable: boolean; closed: boolean };
const STATES = ["drawing", "moving", "reshaping", "far", "barely moved", "text committed", "stays picked", "unpicked", "redo kept", "released after", "hint gone with the release", "by esc", "by cancel"] as const;

function simulate(h: History) {
  const width = STROKE / h.zoom;
  const board: Item[] = [
    { kind: "rect", x: 100, y: 100, w: 200, h: 100, color: RED, width },
    { kind: "arrow", tail: [450, 100], tip: [600, 200], color: RED },
    ...(h.typing ? [{ kind: "text", text: "ab" } as const] : []),
  ];
  const onShape = !h.grab.startsWith("draw");
  const far = h.moves.length > 0 && h.moves.at(-1) !== NEAR;
  const selected = h.picked !== null && onShape && !h.typing;
  const redo = h.undone && !h.typing;
  // 図形を選んでいるあいだは、つまみの上でだけ案内を出す。
  const grabbable = onShape && !far && !(selected && h.grab.startsWith("move"));
  const seen: Seen = { drawn: board, undo: true, redo, selected, grabbable, closed: false };
  // 打ち切られたあとの動きも、離すのも、図形のない所。そこには、つかめるものはない。
  const strayed: Seen = { ...seen, grabbable: seen.grabbable && !h.strays.length };
  const next: Item = { kind: "rect", x: 640, y: 420, w: 60, h: 80, color: RED, width };
  const states: string[] = [
    onShape ? (h.grab.startsWith("move") ? "moving" : "reshaping") : "drawing",
    far ? "far" : "barely moved",
    h.by === "esc" ? "by esc" : "by cancel",
    ...(h.typing ? ["text committed"] : []),
    ...(h.picked !== null && !h.typing ? [selected ? "stays picked" : "unpicked"] : []),
    ...(redo ? ["redo kept"] : []),
    ...(h.strays.includes("release") ? ["released after"] : []),
    ...(grabbable && h.strays.length && h.strays.every((s) => s === "release") ? ["hint gone with the release"] : []),
  ];
  return { board, held: far && h.framed, seen, strayed, after: [...board, next], states };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
let token = 400_000;

async function driver(h: History, observe: Observe) {
  vi.useFakeTimers();
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  const screen = await openEditor(backend, shot);
  try {
    screen.display.zoom = h.zoom;
    const px = ([x, y]: readonly [number, number]): [number, number] => [x * h.zoom, y * h.zoom];
    const tool = (id: string) => {
      screen.click(screen.$(`#tool-${id}`)!);
      flush();
    };
    const drag = (from: [number, number], to: [number, number]) => {
      screen.drag(px(from), px(to));
      flush();
    };
    const frame = async () => {
      await vi.advanceTimersByTimeAsync(40);
      flush();
    };
    const drawn = (): Item[] =>
      screen.drawn().map((d): Item => {
        if (d.kind === "text") return { kind: "text", text: d.text };
        if (d.kind === "path") return { kind: "arrow", tail: d.tail.map(Math.round), tip: d.tip.map(Math.round), color: d.color };
        if (d.kind === "image") throw new Error("画面の canvas に画像が描かれている");
        return d;
      });
    const read = (): Seen => ({
      drawn: drawn(),
      undo: screen.canUndo(),
      redo: screen.canRedo(),
      selected: screen.hints().includes("選ぶのをやめる"),
      grabbable: screen.hints().includes("ドラッグ"),
      closed: backend.argsOf("EditorClose").some(([t]) => t === token),
    });
    tool("rect");
    drag([100, 100], [300, 200]);
    tool("arrow");
    drag([450, 100], [600, 200]);
    if (h.undone) {
      drag([650, 300], [750, 330]);
      screen.key("z", { code: "KeyZ", metaKey: true });
      flush();
    }
    if (h.picked !== null) {
      const at = px(GRABS[h.picked === 0 ? "move rect" : "move arrow"]);
      screen.press(...at);
      screen.release(...at);
      flush();
    }
    if (h.typing) {
      tool("text");
      screen.press(...px([100, 450]));
      screen.release(...px([100, 450]));
      flush();
      screen.write("ab");
      flush();
    }
    tool(h.grab === "draw arrow" ? "arrow" : "rect");
    const [x, y] = GRABS[h.grab];
    screen.moveTo(...px([x, y]));
    screen.press(...px([x, y]));
    flush();
    for (const to of h.moves) screen.moveTo(...px(to === NEAR ? [x + 1, y + 1] : FAR[to]));
    if (h.framed) await frame();
    // 引いている途中が、画面に出ているか（押す前と違うか）。
    observe("held", !isDeepStrictEqual(drawn(), simulate(h).board));

    // 打ち切りを受け取れずに落ちたら、それも記録する（法則は、落ちないことも求める）。
    let error = "";
    try {
      if (h.by === "cancel") screen.cancel();
      else screen.key("Escape", { code: "Escape" });
    } catch (reason) {
      error = String(reason);
    }
    observe("error", error);
    flush();
    observe("interrupted", read());

    for (const stray of h.strays) {
      if (stray === "move") screen.moveTo(...px([390, 480]), h.by === "esc" ? { buttons: 0 } : {});
      else if (stray === "release") screen.release(...px([390, 480]));
      else screen.leave();
      flush();
    }
    await frame();
    observe("strayed", read());

    tool("rect");
    drag([640, 420], [700, 500]);
    await frame();
    observe("next", drawn());
    screen.key("z", { code: "KeyZ", metaKey: true });
    flush();
    observe("undone", drawn());
  } finally {
    screen.dispose();
    vi.useRealTimers();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: change(o.value) } : o));
const constructed = (name: string, enters: string[], start: Partial<History>) => ({ name, enters, build: (g: History): History => ({ ...g, ...start }) });
const LIST = [
  constructed("a new shape, cancelled", ["drawing", "far", "by cancel", "released after"], { grab: "draw rect", moves: [0, 1], framed: true, by: "cancel", strays: ["move", "release"] }),
  constructed("a picked shape, moved, cancelled", ["moving", "stays picked", "redo kept"], { grab: "move rect", picked: 0, undone: true, typing: false, moves: [1], framed: true, by: "cancel", strays: ["release"] }),
  constructed("a handle, cancelled while typing", ["reshaping", "text committed"], { grab: "shape arrow", typing: true, moves: [2], framed: true, by: "cancel", strays: [] }),
  constructed("unpicked by the press", ["unpicked"], { grab: "draw arrow", picked: 1, typing: false, moves: [3], framed: false, by: "cancel" }),
  constructed("barely moved", ["barely moved"], { grab: "move arrow", moves: [NEAR], by: "cancel" }),
  constructed("released off a shape", ["hint gone with the release"], { grab: "move rect", picked: null, moves: [NEAR], by: "cancel", strays: ["release"] }),
  constructed("esc", ["by esc"], { grab: "shape rect", moves: [0], framed: true, by: "esc", strays: ["move", "release"] }),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];

oracleProperty({
  id: "interrupted drag",
  resolve: (h: History) => h,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (h: History) => new Set(simulate(h).states),
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "新しく引いている・動かしている・形を変えている途中のどこで、ポインタの操作が打ち切られても（esc で止めても）、すぐに、置いてあった図形は元の場所と形に戻り、引いていた形は消える。取り消しとやり直しの履歴は変わらず、画面も閉じない。そのあとに届く動き・離したこと・画面の外へ出たことでは、何も変わらない。「ドラッグ」の案内は、最後にマウスがあった所に図形があるときだけ出る（図形を選んでいるあいだは、つまみのときだけ）。次に引いた図形は、ふつうに 1 つ置かれ、1 回で取り消せる。押したときに確定した文字と、押したときにやめた選択は、戻らない。",
    authority:
      "editor.test.tsx「ポインタの操作が打ち切られたら、引いていた形を捨てる」「ポインタの操作が打ち切られたら、動かしていた図形を元に戻す」「引いている途中の esc は、引くのをやめるだけで、閉じない」「動かしている途中の esc は、元の場所に戻すだけで、閉じない」「変えている途中の esc は、元の形に戻すだけで、閉じない」「文字を打っている途中で図形をつかむと、打った文字を確定してから動かす」; create-editor.ts の settle と hints の説明（「動かせることはカーソルでも分かるので、選んでいるときは出さない」）",
    limits: "引いた先は、置いた図形から離れた 4 か所と、つかんだ所のすぐそばだけ。打ち切られたあとのマウスは、図形のない所へだけ動かす。文字は中身だけを見る。",
  },
  histories: { arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 20, fixedSeeds: [1], bases: 1, constructed: LIST, fixed: [] },
  check: (_, trace, expected) => {
    // 引いているところが画面に出ていなければ、打ち切っても何も確かめたことにならない。
    if (expected.held && !valueAt(trace, "held")) return violation("held", "引いているのに、画面に出ていない", "interrupted drag");
    return (
      differs("error", "interrupted drag", valueAt(trace, "error"), "", "打ち切りを受け取れずに落ちた") ??
      differs("interrupted", "interrupted drag", valueAt(trace, "interrupted"), expected.seen, "打ち切ったのに、押す前のとおりでない") ??
      differs("strayed", "interrupted drag", valueAt(trace, "strayed"), expected.strayed, "打ち切ったあとの動きで、画面が変わった") ??
      differs("next", "interrupted drag", valueAt(trace, "next"), expected.after, "打ち切ったあとに引いた図形が、ふつうに置かれない") ??
      differs("undone", "interrupted drag", valueAt(trace, "undone"), expected.board, "打ち切ったあとに引いた図形が、1 回で取り消せない") ??
      pass
    );
  },
  calibrations: [
    { name: "打ち切っても、引いていた形が残る", law: "interrupted drag", history: { constructed: "a new shape, cancelled" }, corrupt: corrupt("interrupted", (v) => ({ ...v, drawn: [...v.drawn, { kind: "rect", x: 350, y: 350, w: 150, h: -50, color: RED, width: 5 }] })) },
    { name: "打ち切ったあとに離すと、動かした先に置かれる", law: "interrupted drag", history: { constructed: "a picked shape, moved, cancelled" }, corrupt: corrupt("strayed", (v) => ({ ...v, drawn: [{ ...v.drawn[0], x: 500 }, ...v.drawn.slice(1)] })) },
    { name: "打ち切ると、やり直せなくなる", law: "interrupted drag", history: { constructed: "a picked shape, moved, cancelled" }, corrupt: corrupt("interrupted", (v) => ({ ...v, redo: false })) },
    { name: "esc で止めると、画面が閉じる", law: "interrupted drag", history: { constructed: "esc" }, corrupt: corrupt("interrupted", (v) => ({ ...v, closed: true })) },
  ],
});
