/*
この oracle は、注釈の画面で図形を引く・動かす・形を変えるときに、どこで離せば何になるかの約束を受け持つ。
途中で打ち切られたときは editor-interrupt.oracle.test.tsx、取り消しとの関係は editor.oracle.test.tsx が受け持つ。
受け持つコードは src/features/editor/create-editor.ts#createEditor。

```ts
押す → 引く → 最後に知らされた所とは別の所で離す   // → 離した所までが図形になる
押す → 画像の外まで引く → 外で離す               // → 外でも引き続けられる。動かした図形は見失わず、つまみは画像の端で止まる
つまみを 2px だけ引いて離す                      // → 何も変わらず、やり直しも残る
```

- 離した所まで（drag ends at release）

モデルは、図形を2つの点（矢印の根元と先、囲いの向かい合う角）で持つ。新しく引くと2点目が、形を変えても2点目が、動かすと両方が動く。
ドライバーはブラウザのまねをする: 画像の外の動きと離したことは、canvas がポインタを確保（setPointerCapture）しているときだけ canvas に届く。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

type Point = readonly [number, number];
type Kind = "rect" | "arrow";
// 置いてある図形（画像のピクセル）。
const BOARD = { rect: { a: [100, 100], b: [300, 200] }, arrow: { a: [450, 100], b: [600, 200] } } as const;
// つかむ場所。draw は図形のない所、move は線の上、shape は2点目のつまみ。
const GRABS = {
  "draw rect": [350, 350],
  "draw arrow": [350, 350],
  "move rect": [100, 150],
  "move arrow": [525, 150],
  "shape rect": BOARD.rect.b,
  "shape arrow": BOARD.arrow.b,
} as const;
type Grab = keyof typeof GRABS;
// 引く先。near は、つかんだ所からの画面の px。fold は、図形の1点目からの画面の px（つまみを向かいに重ねる）。at は画像の場所で、外もある。
type To = { t: "near" | "fold" | "at"; i: number };
const NEAR: Point[] = [[0, 0], [2, 0], [3, 0], [0, -3], [4, 0], [-2, 2], [3, 3], [5, -1]];
const FOLD: Point[] = [[0, 0], [3, 0], [4, 0], [0, 4], [3, 3], [2, 2]];
const AT: Point[] = [[420, 440], [200, 330], [700, 500], [40, 40], [-300, -200], [1100, 900], [400, -60], [860, 300], [5, 595]];
// off は、つまみの中心からずらしてつかむこと。jumped は、マウスを動かさずに押すこと（動いた知らせが届いていない）。
type History = { zoom: number; grab: Grab; off: boolean; jumped: boolean; path: To[]; release: To | null };
const toArb: fc.Arbitrary<To> = fc.oneof(
  fc.record({ t: fc.constant("near" as const), i: fc.nat(NEAR.length - 1) }),
  fc.record({ t: fc.constant("fold" as const), i: fc.nat(FOLD.length - 1) }),
  { weight: 2, arbitrary: fc.record({ t: fc.constant("at" as const), i: fc.nat(AT.length - 1) }) },
);
const historyArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(1, 0.5),
  grab: fc.constantFrom(...(Object.keys(GRABS) as Grab[])),
  off: fc.boolean(),
  jumped: fc.boolean(),
  path: fc.array(toArb, { maxLength: 4 }),
  release: fc.option(toArb),
});

const kindOf = (h: History) => h.grab.split(" ")[1] as Kind;
// 押す場所と、引く先の場所（画像のピクセル）。
const startOf = (h: History): Point => {
  const [x, y] = GRABS[h.grab];
  return h.off && h.grab.startsWith("shape") ? [x - 3 / h.zoom, y + 2 / h.zoom] : [x, y];
};
const pointOf = (h: History, { t, i }: To): Point => {
  if (t === "at") return AT[i];
  const [from, by] = t === "near" ? [startOf(h), NEAR[i]] : [h.grab.startsWith("draw") ? GRABS[h.grab] : BOARD[kindOf(h)].a, FOLD[i]];
  return [from[0] + by[0] / h.zoom, from[1] + by[1] / h.zoom];
};
// 離す場所。release がなければ、最後に動かした所（動かしていなければ、押した所）で離す。
const releaseOf = (h: History): Point => {
  const last = h.release ?? h.path.at(-1);
  return last ? pointOf(h, last) : startOf(h);
};
const outside = ([x, y]: Point) => x < 0 || y < 0 || x > SHOT.width || y > SHOT.height;

// ── モデル ───────────────────────────────────────────────

const STROKE = 5;
const EDGE = 16;
const STATES = [
  "drawn", "too small to draw", "moved", "barely moved", "reshaped", "folded away", "moved and came back", "released elsewhere", "released outside", "went outside", "never reported", "pressed without moving there",
] as const;
type Shape = { kind: Kind; a: Point; b: Point };
type Item = { kind: "rect"; x: number; y: number; w: number; h: number; width: number } | { kind: "arrow"; tail?: number[]; tip?: number[] };

const near3 = (n: number) => Math.round(n * 1000) / 1000 + 0;
const look = ({ kind, a, b }: Shape, zoom: number): Item => {
  if (kind === "rect") return { kind, x: near3(Math.min(a[0], b[0])), y: near3(Math.min(a[1], b[1])), w: near3(Math.abs(a[0] - b[0])), h: near3(Math.abs(a[1] - b[1])), width: STROKE / zoom };
  // 短い矢印は、矢じりだけになって根元と先を読めないので、あることだけを見る。
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 60 ? { kind } : { kind, tail: a.map(Math.round), tip: b.map(Math.round) };
};
// 画面に見えるもの。長さ 0 の矢印は、引いている途中でも何も見えない。
const looks = (shapes: Shape[], zoom: number) => shapes.filter((s) => s.kind === "rect" || Math.hypot(s.a[0] - s.b[0], s.a[1] - s.b[1]) > 0).map((s) => look(s, zoom));
const longest = ({ kind, a, b }: Shape) => (kind === "rect" ? Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) : Math.hypot(a[0] - b[0], a[1] - b[1]));
const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

function simulate(h: History) {
  const kind = kindOf(h);
  const start = startOf(h);
  const verb = h.grab.split(" ")[0] as "draw" | "move" | "shape";
  const board: Shape[] = [{ kind: "rect", ...BOARD.rect }, { kind: "arrow", ...BOARD.arrow }];
  const index = kind === "rect" ? 0 : 1;
  const old = board[index];
  let started = false;
  // ポインタがそこにあるときの図形。動かしはじめる（画面で 3px）までは、もとのまま。
  const shapeAt = (p: Point): Shape => {
    if (verb === "draw") return { kind, a: start, b: p };
    // つかんだ所は、画像の端から画面の 16px 内側にとどまる。つまみは、画像の中にとどまる。
    const inset = EDGE / h.zoom;
    const by: Point = verb === "move"
      ? [clamp(p[0], inset, SHOT.width - inset) - start[0], clamp(p[1], inset, SHOT.height - inset) - start[1]]
      : [p[0] - start[0], p[1] - start[1]];
    started ||= Math.hypot(...by) * h.zoom >= 3;
    if (!started) return old;
    const shift = (q: Point): Point => [q[0] + by[0], q[1] + by[1]];
    if (verb === "move") return { kind, a: shift(old.a), b: shift(old.b) };
    const [x, y] = shift(old.b);
    return { kind, a: old.a, b: [clamp(x, 0, SHOT.width), clamp(y, 0, SHOT.height)] };
  };
  const withShape = (s: Shape) => (verb === "draw" ? [...board, s] : board.map((b, i) => (i === index ? s : b)));
  const points = h.path.map((to) => pointOf(h, to));
  const held = points.map((p) => looks(withShape(shapeAt(p)), h.zoom));
  const end = shapeAt(releaseOf(h));
  const small = longest(end) * h.zoom < 4;
  const dropped = verb !== "move" && small;
  const changed = verb === "draw" ? !small : !dropped && JSON.stringify(end) !== JSON.stringify(old);
  const after = looks(changed ? withShape(end) : board, h.zoom);
  const states: string[] = [
    verb === "draw" ? (small ? "too small to draw" : "drawn") : !started ? "barely moved" : verb === "move" ? "moved" : small ? "folded away" : "reshaped",
    ...(verb !== "draw" && started && !changed && !small ? ["moved and came back"] : []),
    ...(h.release && h.path.length ? ["released elsewhere"] : []),
    ...(h.path.length === 0 && h.release ? ["never reported"] : []),
    ...(outside(releaseOf(h)) ? ["released outside"] : []),
    ...(points.some(outside) ? ["went outside"] : []),
    ...(h.jumped ? ["pressed without moving there"] : []),
  ];
  // redo は、押す前にやり直せるものを置いてあるので、変わらなければ残る。
  return { pressed: { grabbable: verb !== "draw" }, held, end: { drawn: after, redo: !changed, selected: verb !== "draw" }, states };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
let token = 500_000;

async function driver(h: History, observe: Observe) {
  vi.useFakeTimers();
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  const screen = await openEditor(backend, shot);
  try {
    screen.display.zoom = h.zoom;
    const px = ([x, y]: Point): [number, number] => [x * h.zoom, y * h.zoom];
    const frame = async () => {
      await vi.advanceTimersByTimeAsync(40);
      flush();
    };
    const tool = (id: string) => {
      screen.click(screen.$(`#tool-${id}`)!);
      flush();
    };
    const drawn = (): Item[] =>
      screen.drawn().map((d): Item => {
        if (d.kind === "rect") return { kind: "rect", x: near3(d.x), y: near3(d.y), w: near3(d.w), h: near3(d.h), width: d.width };
        if (d.kind !== "path") throw new Error(`思いがけないものが描かれている: ${d.kind}`);
        const long = Math.hypot(d.tail[0] - d.tip[0], d.tail[1] - d.tip[1]) >= 60;
        return long ? { kind: "arrow", tail: d.tail.map(Math.round), tip: d.tip.map(Math.round) } : { kind: "arrow" };
      });
    for (const kind of ["rect", "arrow"] as const) {
      tool(kind);
      screen.drag(px(BOARD[kind].a), px(BOARD[kind].b));
      flush();
    }
    // やり直せるものを 1 つ置いておく。
    screen.drag(px([650, 400]), px([750, 450]));
    screen.key("z", { code: "KeyZ", metaKey: true });
    flush();
    screen.moveTo(...px([380, 560]));
    flush();

    let captured = false;
    screen.canvas.setPointerCapture = (id) => void (captured = id === 7);
    tool(kindOf(h));
    const start = startOf(h);
    if (!h.jumped) screen.moveTo(...px(start));
    screen.press(...px(start));
    flush();
    observe("pressed", { grabbable: screen.hints().includes("ドラッグ") });
    const reaches = (p: Point) => captured || !outside(p);
    for (const [i, to] of h.path.entries()) {
      const p = pointOf(h, to);
      if (reaches(p)) screen.moveTo(...px(p));
      await frame();
      observe(`held ${i + 1}`, drawn());
    }
    const end = releaseOf(h);
    if (reaches(end)) screen.release(...px(end));
    flush();
    observe("released", { drawn: drawn(), redo: screen.canRedo(), selected: screen.hints().includes("選ぶのをやめる") });
    await frame();
    observe("settled", { drawn: drawn(), redo: screen.canRedo(), selected: screen.hints().includes("選ぶのをやめる") });
  } finally {
    screen.dispose();
    vi.useRealTimers();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: change(o.value) } : o));
const at = (i: number): To => ({ t: "at", i });
const near = (i: number): To => ({ t: "near", i });
const fold = (i: number): To => ({ t: "fold", i });
const constructed = (name: string, enters: string[], start: Partial<History>) => ({ name, enters, build: (g: History): History => ({ ...g, ...start }) });
const LIST = [
  constructed("a new shape, released elsewhere", ["drawn", "released elsewhere"], { grab: "draw rect", path: [at(0)], release: at(2) }),
  constructed("a new shape, never reported, released outside", ["drawn", "never reported", "released outside"], { grab: "draw arrow", path: [], release: at(5) }),
  constructed("moved out of the image", ["moved", "went outside", "released outside"], { grab: "move rect", path: [at(4), at(7)], release: null }),
  constructed("a handle, out of the image", ["reshaped", "went outside", "released outside"], { grab: "shape arrow", path: [at(6)], release: at(5) }),
  constructed("a handle, barely moved", ["barely moved", "pressed without moving there"], { grab: "shape rect", jumped: true, path: [near(1)], release: null }),
  constructed("a handle, folded away", ["folded away"], { grab: "shape rect", off: false, path: [at(0)], release: fold(1) }),
  constructed("too small", ["too small to draw"], { grab: "draw rect", path: [near(1)], release: null }),
  constructed("moved and came back", ["moved and came back"], { grab: "move arrow", path: [at(0)], release: near(0) }),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];
const smallest = (name: string, grab: Grab, zoom: number, release: To): { name: string; history: History } => ({ name, history: { zoom, grab, off: false, jumped: false, path: [], release } });

oracleProperty({
  id: "drag ends at release",
  resolve: (h: History) => h,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (h: History) => new Set(simulate(h).states),
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんなに引いても、図形は、押した所から離した所までで決まる。途中の道すじや、最後に知らされた場所には左右されない。新しく引けば、押した所から離した所までの図形になる。動かせば、引いたぶんだけ動き、つかんだ所は画像の端から画面の 16px 内側にとどまる。つまみなら、その点だけが引いたぶん動き、画像の外へは出ない。画像の外へ出ても引き続けられ、外で離してもそこで終わる。ただし、画面で 4px に満たない新しい図形は置かず、一度も 3px 以上引かなかったか、4px に満たない大きさに縮めたか、元の所へ戻したときは、何も変わらず、やり直しも残る。引いているあいだも、そこで離したときの形が見える（縮めている途中と、新しい図形は、小さくても見える。長さ 0 の矢印だけは見えない）。押したあとは、つかんだ図形が選ばれる。",
    authority:
      "editor.test.tsx「離した場所が最後に動かした場所と違っても、離した場所までを図形にする」「動かすときも、離した場所までを動かした先にする」「形を変えるときも、離した場所までを変えた形にする」「画像の外まで引いても、つかんだ場所は端から画面の 16px 内側にとどまる」「つまみは画像の外へは出ない」「画面で 4px に満たない動きは、注釈にしない」「押しただけと、画面で 3px に満たない動きでは動かさず、取り消しの履歴も変えない」「いったん動きはじめたら、元の場所の近くへ戻しても付いてくる」「押しただけ・3px に満たない動き・押してすぐ離したほどの大きさになる変え方では、形を変えず、取り消しの履歴も変えない」「図形をつかむと、その場で案内とカーソルが動かす用になる」「矢印: …」（ポインタの確保）",
    limits: "つかむ所は、画像の端から 16px より内側だけ。画像の外の動きが届くかどうかは、ポインタの確保（setPointerCapture）で決まるとする。画像の画素 60 に満たない矢印は、あることだけを見る。線の色は見ない。",
  },
  histories: {
    arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 40, fixedSeeds: [1], bases: 1, constructed: LIST,
    // ちょうど境目の大きさ。
    fixed: [
      smallest("draws at exactly 4px", "draw rect", 0.5, near(4)),
      smallest("moves at exactly 3px", "move rect", 0.5, near(2)),
      smallest("reshapes to exactly 4px", "shape arrow", 1, fold(2)),
    ],
  },
  check: (h, trace, expected) => {
    const law = "drag ends at release";
    const pressed = differs("pressed", law, valueAt(trace, "pressed"), expected.pressed, "押した所にあるものと、案内が合わない");
    if (pressed) return pressed;
    for (const [i, want] of expected.held.entries()) {
      const verdict = differs(`held ${i + 1}`, law, valueAt(trace, `held ${i + 1}`), want, "引いている途中の形が、そこで離したときの形と違う");
      if (verdict) return verdict;
    }
    return (
      differs("released", law, valueAt(trace, "released"), expected.end, "離したあとの形が、押した所と離した所で決まっていない") ??
      differs("settled", law, valueAt(trace, "settled"), expected.end, "離したあとに、形が変わった") ??
      pass
    );
  },
  calibrations: [
    { name: "最後に知らされた所までの図形になる", law: "drag ends at release", history: { constructed: "a new shape, released elsewhere" }, corrupt: corrupt("released", (v) => ({ ...v, drawn: [...v.drawn.slice(0, 2), { ...v.drawn[2], w: 70, h: 90 }] })) },
    { name: "画像の外で離すと、図形が置かれない", law: "drag ends at release", history: { constructed: "a new shape, never reported, released outside" }, corrupt: corrupt("released", (v) => ({ ...v, drawn: v.drawn.slice(0, 2) })) },
    { name: "2px の動きで、やり直せなくなる", law: "drag ends at release", history: { constructed: "a handle, barely moved" }, corrupt: corrupt("released", (v) => ({ ...v, redo: false })) },
    { name: "画像の外まで動かすと、図形も外へ出る", law: "drag ends at release", history: { constructed: "moved out of the image" }, corrupt: corrupt("held 1", (v) => [{ ...v[0], x: -300 }, v[1]]) },
  ],
});
