// 注釈画面の oracle（editor.oracle.test.tsx）が使う、操作の並びの組み立てと、手で持つ取り消しの規則・図形の一覧。
// テストを登録しないので、oracle ファイルの解決（resolve）とモデルの両方から読める。
// 本番のコードは読まない。使う数値は、ドキュメントとテストに書かれたもの（下の出どころ）を写している。

// ── 並びの文法 ──────────────────────────────────────────────

// 生成する操作。どれも、利用者が画面でする操作の1回分。
export const OPS = [
  "draw",
  "draw",
  "tiny",
  "nudge",
  "move",
  "moveBack",
  "reshape",
  "reshapeBack",
  "edgePull",
  "recolor",
  "resize",
  "textAdd",
  "retype",
  "textStep",
  "delete",
  "undo",
  "undo",
  "redo",
  "typeUndo",
  "typeStyle",
  "next",
  "escDraw",
  "escDrag",
  "escType",
  "escRetype",
  "pick",
  "typeKeys",
  "select",
  "modKey",
  "undoPicked",
  "beside",
  "typeOver",
  "stepNothing",
] as const;
export type Op = (typeof OPS)[number];

// 操作と、その中身を決める4つの数（どの図形・どの向き・どの色などを、それぞれの操作が自分で読む）。
export type Step = { op: Op; p: number; q: number; r: number; s: number };
// zoom は表示の倍率（画面の px ÷ 画像のピクセル）。縮めて出している大きな画像では 0.5。
// end は、並びのあとの閉じ方（閉じ方とコピーの法則だけが使う。ほかの法則は ↵ で閉じる）。
export type History = { zoom: number; steps: Step[]; end?: End };
// ↵・⌘C・メニューのコピー（⌘C がメニューの「コピー」として届く）・帯のコピーのボタン・esc は、どれもコピーして閉じる。
// held enter は、押しっぱなしの ↵ の繰り返しを先に送ってから（何も起きない）、↵ を押す。
export const ENDS = ["enter", "command C", "menu copy", "copy button", "esc", "held enter"] as const;
// failed copy は、↵ のコピーが一度失敗してから（Go が理由を返す）、もう一度 ↵ を押す（コピーの失敗の法則だけが使う）。
export type End = (typeof ENDS)[number] | "failed copy";
export const ZOOMS = [1, 0.5];
export const MAX_STEPS = 14;
export const PARAM = 9999;

// 打つ文字。空・空白だけ・末尾に空白（確定で落ちる）・途中に空白を含む。長さは3文字まで。
export const TEXTS = ["", " ", "あ", "ab", "ab ", "x y"];

// ── ドライバーに渡す、画面への入力 ──────────────────────────────

// 座標は画像のピクセル。ドライバーが表示の倍率を掛けて画面の位置にする。
export type Command =
  // free は効かないはずのキー、acts は効くキー（ドライバーは、そのキーのふつうの働きを止めたかどうかを読む）。
  | { t: "key"; key: string; code: string; meta?: boolean; shift?: boolean; ctrl?: boolean; alt?: boolean; free?: boolean; acts?: boolean }
  | { t: "press" | "move" | "release" | "dbl"; x: number; y: number }
  | { t: "click"; id: string }
  | { t: "write"; text: string }
  | { t: "next" }
  // その場で帯の案内を読む（操作の途中の様子を見る。画面には何もしない）。
  | { t: "peek" }
  // 描き直しを待ってから、いま見えている注釈を読む（ドラッグの途中の見た目を見る）。
  | { t: "frame" };

// 1つの操作の結果。effect は見た目と取り消しの履歴に何が起きるべきか。
// change: 見た目が変わり、取り消しの履歴に1段積まれる。noop: 見た目も履歴も変わらない。
// undo / redo: 取り消し・やり直し（戻れる先・進める先がなければ、何も変わらない）。
// reset: 次の画像が届いて、注釈も戻り先も進み先も空になる。
// commit は、取り消し・やり直しの前に、打っていた文字の確定（見た目を変える操作）が先に起きること。その見た目は、まだ画面に出ていない。
export type Effect = "change" | "noop" | "undo" | "redo" | "reset";
// shapes は、その操作のあとにあるべき図形の一覧（simulate が入れる）。
// picked は、その操作のあとに帯で押されているべき道具・色・太さ（simulate が入れる）。
export type Picked = { tool: ToolId; color: number; size: number };
// peek は、操作の途中で帯の案内を読んだときの様子: 打っている途中か、選んでいる図形（テキストか、ほかか）、取り消せるか。
// box は、打っている途中なら、入力欄が出ているべき場所・大きさ・色: 確定したときの文字と同じ（x と 1行目の上端 top は画像のピクセル、
// px は画面での文字の大きさ、color は COLORS の番号）。
export type Box = { x: number; top: number; px: number; color: number };
// which は、選んでいる図形か、打ち直している文字の番号（重なりの下から数える）。
export type Peek = { editing: boolean; selected: "text" | "shape" | null; canUndo: boolean; box?: Box; which?: number };
export type Planned = { commands: Command[]; effect: Effect; labels: string[]; commit?: boolean; shapes?: Shape[]; picked?: Picked; peek?: Peek };

// ── 画面の大きさと、ドキュメント・テストに書かれた数値 ─────────────────────

// 画像の大きさ（test/backend.ts の SHOT）。これを横 4・縦 3 のマスに分け、1マスに図形を1つずつ置く。
// 図形どうしが重ならないので、つかむ場所が別の図形に当たることがない（重なりの規則は、この oracle の外）。
const W = 800;
const H = 600;
const CELL = 200;
const COLS = 4;
const CELLS = 12;
// 画面で 3px に満たない動きは、動かしたことにしない（editor.test.tsx:918, :939）。
const NUDGE = 3;
// 動かしている間、つかんだ場所は画像の端から画面の 16px 内側にとどまる（editor.test.tsx「画像の外まで引いても…16px 内側」）。
const EDGE = 16;
// 太さの小・中・大で、文字は 16・24・36px（editor.test.tsx:729）。
const FONTS = [16, 24, 36];
// 囲いの線の太さ（画面の px。editor.test.tsx の太さのテスト）と、線の縁からつかめる距離。線のすぐ脇を押す場所を決めるのにだけ使う。
const STROKES = [3, 5, 8];
const REACH = 6;
// ⌘+ / ⌘− で1段ずつ変える文字の大きさ（create-editor.ts の FONT_STEPS の説明と editor.test.tsx:1703, :1725）。
const FONT_STEPS = [12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 56, 64, 72, 96];
// テキストは、この大きさまでしか大きくしない（マスからはみ出さないように）。
const TEXT_MAX_PX = 36;
// 確定した文字は、1行目の縦の中央が押した場所になり、行の高さは文字の大きさの 1.3 倍（editor.test.tsx:551, :757）。
export const LINE = 1.3;

// ── 手で持つ図形 ──────────────────────────────────────────

// 本番の図形（shapes.ts の Shape）と同じ3種類。色は COLORS の番号、size は SIZES の番号で持つ（モデルだけの持ち方）。
// テキストの px は、画面での文字の大きさ。edge は、左の辺が画像の左端（x = 0）にある囲い（モデルだけの印）。
type Arrow = { kind: "arrow"; cell: number; x1: number; y1: number; x2: number; y2: number; color: number; size: number };
type Rect = { kind: "rect"; cell: number; x: number; y: number; w: number; h: number; color: number; size: number; edge: boolean };
type Text = { kind: "text"; cell: number; x: number; y: number; text: string; color: number; px: number };
export type Shape = Arrow | Rect | Text;

// 道具は、帯の左から矢印・囲い・テキスト（docs/usage.md の道具の表。ボタンの id は tool-<id>）。
export const TOOL_IDS = ["arrow", "rect", "text"] as const;
export type ToolId = (typeof TOOL_IDS)[number];
// 開いた直後は、矢印・赤・中（editor.test.tsx「帯には、道具・色・太さ・やり直し・コピーが並ぶ。はじめは矢印・赤・中」）。
export const FIRST_PICKED: Picked = { tool: "arrow", color: 0, size: 1 };
type State = { shapes: Shape[]; past: Shape[][]; future: Shape[][]; color: number; size: number; tool: ToolId };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const origin = (cell: number) => ({ cx: (cell % COLS) * CELL, cy: Math.floor(cell / COLS) * CELL });
const sign = (n: number) => (n % 2 ? -1 : 1);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

// 図形をつかむ点。囲いは左の辺の中央、矢印は軸の中央、テキストは左上のすぐ内側。
// どれも、つまみ（囲いの角・矢印の端）から画面の 8px より離れている。
function grabOf(shape: Shape) {
  if (shape.kind === "rect") return { x: shape.x, y: shape.y + shape.h / 2 };
  if (shape.kind === "arrow") return { x: (shape.x1 + shape.x2) / 2, y: (shape.y1 + shape.y2) / 2 };
  return { x: shape.x + 2, y: shape.y + 2 };
}

// 図形が収まっているべき範囲（マスの中の座標）。
// 囲いとテキストは 40〜185、矢印は矢じりの幅のぶん内側の 50〜150。端の囲いだけは、左の辺が x = 0 のまま。
// テキストは、いちばん長い3文字を最大の大きさにしても収まる幅と高さで見る。
function fits(shape: Shape, zoom: number) {
  const { cx, cy } = origin(shape.cell);
  const inside = (x0: number, y0: number, x1: number, y1: number, lo: number, hi: number) =>
    x0 >= cx + lo && y0 >= cy + lo && x1 <= cx + hi && y1 <= cy + hi;
  if (shape.kind === "arrow") {
    const long = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) >= 45;
    const [x0, x1] = [Math.min(shape.x1, shape.x2), Math.max(shape.x1, shape.x2)];
    const [y0, y1] = [Math.min(shape.y1, shape.y2), Math.max(shape.y1, shape.y2)];
    return long && inside(x0, y0, x1, y1, 50, 150);
  }
  if (shape.kind === "rect") {
    if (shape.w < 50 || shape.h < 50) return false;
    if (shape.edge) return shape.x === 0 && shape.y >= cy + 40 && shape.y + shape.h <= cy + 185 && shape.w <= 150;
    return inside(shape.x, shape.y, shape.x + shape.w, shape.y + shape.h, 40, 185);
  }
  const width = (3 * TEXT_MAX_PX) / 2 / zoom;
  const height = (LINE * TEXT_MAX_PX) / zoom;
  return inside(shape.x, shape.y, shape.x + width, shape.y + height, 40, 185);
}

function movedBy(shape: Shape, dx: number, dy: number): Shape {
  if (shape.kind === "arrow") return { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy, x2: shape.x2 + dx, y2: shape.y2 + dy };
  return { ...shape, x: shape.x + dx, y: shape.y + dy };
}

// requested を、収まる範囲で 0 に近づけていく（収まらなければ 0）。
function fitDelta(make: (d: number) => Shape, requested: number, zoom: number) {
  for (let d = requested; d !== 0; d -= Math.sign(d)) if (fits(make(d), zoom)) return d;
  return 0;
}

// 本番の「画面で 3px に満たない動きは動かさない」。
const moves = (dx: number, dy: number, zoom: number) => Math.hypot(dx, dy) * zoom >= NUDGE;

// 文字を1段大きく・小さく。端の段より先へは変えない（editor.test.tsx:1725）。
function stepped(px: number, step: 1 | -1) {
  const i = FONT_STEPS.indexOf(px);
  return FONT_STEPS[clamp(i + step, 0, FONT_STEPS.length - 1)];
}

const key = (k: string, code: string, extra: { meta?: boolean; shift?: boolean; ctrl?: boolean; alt?: boolean; free?: boolean; acts?: boolean } = {}): Command => ({ t: "key", key: k, code, ...extra });
// ⌘+ と ⌘−。US の ⌘=、JIS の ⌘; と ⌘⇧;（+）、テンキーの ⌘+ / ⌘−。どれも効き、WebView の拡大・縮小にはさせない。
const GROW_KEYS: [string, string, boolean][] = [["=", "Equal", false], [";", "Semicolon", false], ["+", "Semicolon", true], ["+", "NumpadAdd", false]];
const SHRINK_KEYS: [string, string, boolean][] = [["-", "Minus", false], ["-", "NumpadSubtract", false]];
const stepKey = (grow: boolean, s: number): Command => {
  const [k, code, shift] = (grow ? GROW_KEYS : SHRINK_KEYS)[s % (grow ? GROW_KEYS.length : SHRINK_KEYS.length)];
  return key(k, code, { meta: true, shift, acts: true });
};

// 修飾キーの組み合わせ。
type Mods = { meta?: boolean; shift?: boolean; ctrl?: boolean; alt?: boolean };
const M = (names: string): Mods => ({ meta: names.includes("⌘"), shift: names.includes("⇧"), ctrl: names.includes("⌃"), alt: names.includes("⌥") });
// 効く組み合わせのほかの、修飾キーの組み合わせ。帯のキー（A・R・T・1〜6）と ↵ は修飾キーなしでだけ効く。esc と ⌫・Delete は、
// 修飾キーなしか ⇧ だけで効く。C と Z は ⌘ か ⌘⇧ で効く（コピー・取り消し・やり直し）。⌘+ / ⌘− は ⌘ か ⌘⇧ で効く。
const NOT_PLAIN = ["⇧", "⌘", "⌃", "⌥", "⌘⇧", "⌘⌃", "⌘⌥", "⌃⇧", "⌥⇧"].map(M);
const NOT_SHIFTED = ["⌘", "⌃", "⌥", "⌘⌃", "⌘⌥", "⌃⇧", "⌥⇧"].map(M);
const NOT_COMMAND = ["", "⇧", "⌃", "⌥", "⌘⌃", "⌘⌥", "⌃⇧"].map(M);
const SHIFTED_DIGITS = "!@#$%^";
// 効かないはずのキーと、その組み合わせ（[キー, コード, ⇧ を押したときのキー, 組み合わせ]）。
export const FREE_KEYS: [string, string, string, Mods[]][] = [
  ["a", "KeyA", "A", NOT_PLAIN],
  ["r", "KeyR", "R", NOT_PLAIN],
  ["t", "KeyT", "T", NOT_PLAIN],
  ...[1, 2, 3, 4, 5, 6].map((n): [string, string, string, Mods[]] => [String(n), "Digit" + n, SHIFTED_DIGITS[n - 1], NOT_PLAIN]),
  ["Enter", "Enter", "Enter", NOT_PLAIN],
  ["Escape", "Escape", "Escape", NOT_SHIFTED],
  ["Backspace", "Backspace", "Backspace", NOT_SHIFTED],
  ["Delete", "Delete", "Delete", NOT_SHIFTED],
  ["c", "KeyC", "C", NOT_COMMAND],
  ["z", "KeyZ", "Z", NOT_COMMAND],
  ["=", "Equal", "+", NOT_COMMAND],
  ["-", "Minus", "_", NOT_COMMAND],
];
const ESC = key("Escape", "Escape", { acts: true });
const FRAME: Command = { t: "frame" };
const at = (t: "press" | "move" | "release" | "dbl", p: { x: number; y: number }): Command => ({ t, x: p.x, y: p.y });
// 1 フレームのあいだに 2 回動かすための、途中の場所。
const between = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const click = (p: { x: number; y: number }) => [at("press", p), at("release", p)];

// ── 並びを、画面への入力と、起きるべきことに直す ─────────────────────────

// 並びの各操作を、いまの状態で意味のある入力に直す（対象がなければ、できる操作に置き換える）。
// 取り消しの規則は、承認された法則そのもの: 見た目を変えた操作だけが1段積まれ、⌘Z で1段戻り、⇧⌘Z で1段進み、
// 見た目を変える新しい操作はやり直し先を捨てる。見た目を変えない操作は、どちらも変えない。
export function simulate(history: History): Planned[] {
  const zoom = history.zoom;
  const state: State = { shapes: [], past: [], future: [], ...FIRST_PICKED };
  const out: Planned[] = [];
  for (const step of history.steps) {
    const before = state.shapes;
    const pending = state.future.length > 0;
    const planned = plan(state, step, zoom);
    if (planned.effect === "change" || planned.effect === "noop") {
      planned.effect = same(before, state.shapes) ? "noop" : "change";
      if (planned.effect === "change") {
        state.past = [...state.past, before];
        state.future = [];
        if (pending) planned.labels.push("redo discarded by a change");
      } else if (pending) planned.labels.push("no-op while redo is pending");
    }
    out.push({ ...planned, shapes: state.shapes, picked: { tool: state.tool, color: state.color, size: state.size } });
  }
  return out;
}

const free = (state: State) => Array.from({ length: CELLS }, (_, i) => i).filter((c) => !state.shapes.some((s) => s.cell === c));

function plan(state: State, step: Step, zoom: number): Planned {
  const { p, q, r, s } = step;
  const n = state.shapes.length;
  const cells = free(state);
  const pick = <T extends Shape>(list: T[]) => list[p % list.length];
  const indexOf = (shape: Shape) => state.shapes.indexOf(shape);
  const set = (i: number, shape: Shape) => (state.shapes = state.shapes.map((x, j) => (j === i ? shape : x)));
  const result = (labels: string[], commands: Command[], effect: Effect = "change"): Planned => ({ commands, effect, labels });

  // 対象がない操作は、描くか、押すだけに置き換える。
  const fallback = (): Planned => (cells.length ? plan(state, { ...step, op: "draw" }, zoom) : plan(state, { ...step, op: "nudge" }, zoom));
  // 空いたマスに、テキストの道具で文字を打ち始める（まだ確定しない）。確定したときに入るテキストも返す。
  const startTyping = (typed: string) => {
    const cell = cells[p % cells.length];
    const { cx, cy } = origin(cell);
    const px = FONTS[state.size];
    const point = { x: cx + 40 + (r % 21), y: cy + 100 };
    const text = typed.replace(/\s+$/, "");
    const label: Text | null = text.trim() ? { kind: "text", cell, x: point.x, y: point.y - (px * LINE) / 2 / zoom, text, color: state.color, px } : null;
    state.tool = "text";
    return { label, point, commands: [key("t", "KeyT"), ...click(point), { t: "write", text: typed } as Command] };
  };
  const undoOnce = (labels: string[]) => {
    if (!state.past.length) return void labels.push("nothing to undo");
    state.future = [...state.future, state.shapes];
    state.shapes = state.past[state.past.length - 1];
    state.past = state.past.slice(0, -1);
  };
  const redoOnce = (labels: string[]) => {
    if (!state.future.length) return void labels.push("nothing to redo");
    state.past = [...state.past, state.shapes];
    state.shapes = state.future[state.future.length - 1];
    state.future = state.future.slice(0, -1);
  };

  switch (step.op) {
    case "draw": {
      if (!cells.length) return plan(state, { ...step, op: "nudge" }, zoom);
      const cell = cells[p % cells.length];
      const { cx, cy } = origin(cell);
      const kind = q % 3 === 2 && cell % COLS === 0 ? "edge" : q % 3 === 0 ? "arrow" : "rect";
      state.tool = kind === "arrow" ? "arrow" : "rect";
      if (kind === "arrow") {
        const a = { x: cx + 50 + (r % 11), y: cy + 50 + (s % 101) };
        const b = { x: cx + 130 + (s % 21), y: cy + 50 + (r % 101) };
        state.shapes = [...state.shapes, { kind: "arrow", cell, x1: a.x, y1: a.y, x2: b.x, y2: b.y, color: state.color, size: state.size }];
        return result(["draw"], [key("a", "KeyA"), at("press", a), at("move", between(a, b)), at("move", b), FRAME, at("release", b)]);
      }
      const edge = kind === "edge";
      const a = { x: edge ? 0 : cx + 40 + (r % 21), y: cy + 40 + (s % 21) };
      const b = { x: a.x + (edge ? 100 : 80) + (s % 21), y: a.y + 80 + (r % 21) };
      state.shapes = [...state.shapes, { kind: "rect", cell, x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y, color: state.color, size: state.size, edge }];
      return result([edge ? "draw at the edge" : "draw"], [key("r", "KeyR"), at("press", a), at("move", between(a, b)), at("move", b), FRAME, at("release", b)]);
    }
    case "tiny": {
      // 図形のない所を押してすぐ離す。描くには短すぎるので、何も起きない。
      // q が奇数なら、画面で 3px だけ引いて離す（4 で割った余りが 1 なら矢印、3 なら囲い）。
      if (!cells.length) return plan(state, { ...step, op: "nudge" }, zoom);
      const { cx, cy } = origin(cells[p % cells.length]);
      const from = { x: cx + 100, y: cy + 100 };
      const to = { x: from.x + 3 / zoom, y: from.y };
      const rect = q % 4 === 3;
      state.tool = rect ? "rect" : "arrow";
      const pickTool = rect ? key("r", "KeyR") : key("a", "KeyA");
      if (q % 2) return result(["tiny drag"], [pickTool, at("press", from), at("move", to), FRAME, at("release", to)], "noop");
      return result(["click on empty"], [pickTool, ...click(from)], "noop");
    }
    case "nudge": {
      // 図形をつかんで、画面で 2px だけ動かして離す。動かしたことにならない。
      // q が奇数なら、ちょうど 3px 動かす。3px からは動かしたことになる（editor.test.tsx「3px 動かせば動き…」）。
      if (!n) return fallback();
      const shape = pick(state.shapes);
      const g = grabOf(shape);
      const exact = q % 2 === 1 ? [3 / zoom, -3 / zoom].find((d) => fits(movedBy(shape, d, 0), zoom)) : undefined;
      if (exact === undefined) {
        const to = { x: g.x + 2 / zoom, y: g.y };
        return result(["nudge"], [at("press", g), at("move", to), FRAME, at("release", to), ESC], "noop");
      }
      set(indexOf(shape), movedBy(shape, exact, 0));
      const to = { x: g.x + exact, y: g.y };
      return result(["nudge by 3px"], [at("press", g), at("move", to), FRAME, at("release", to), ESC]);
    }
    case "move":
    case "moveBack": {
      if (!n) return fallback();
      const shape = pick(state.shapes);
      const i = indexOf(shape);
      // 端の囲いは、横には動かさない（はじめから端にある図形は外へ行かない、という別の規則を避ける）。
      const wantX = shape.kind === "rect" && shape.edge ? 0 : sign(q) * (10 + (r % 16));
      const wantY = sign(r) * (s % 26);
      const dx = fitDelta((d) => movedBy(shape, d, 0), wantX, zoom);
      const dy = fitDelta((d) => movedBy(shape, dx, d), wantY, zoom);
      const g = grabOf(shape);
      const to = { x: g.x + dx, y: g.y + dy };
      if (step.op === "moveBack") {
        // 遠くまで動かしてから、ちょうど元の場所に戻して離す。
        return result(["moved back"], [at("press", g), at("move", to), at("move", g), at("release", g), ESC], "noop");
      }
      if (moves(dx, dy, zoom)) set(i, movedBy(shape, dx, dy));
      return result(["move"], [at("press", g), at("move", between(g, to)), at("move", to), FRAME, at("release", to), ESC]);
    }
    case "reshape":
    case "reshapeBack": {
      const handled = state.shapes.filter((x): x is Arrow | Rect => x.kind !== "text");
      if (!handled.length) return fallback();
      const shape = pick(handled);
      const i = indexOf(shape);
      // つまみと、つまみを dx・dy 動かした形。囲いの角は、その角だけが動き、向かいの角はそのまま（editor.test.tsx「囲いの角をつかむと、向かいの角を残して大きさが変わる」）。
      let point: { x: number; y: number };
      let make: (dx: number, dy: number) => Shape;
      if (shape.kind === "arrow") {
        const end = q % 2 ? 2 : 1;
        point = end === 1 ? { x: shape.x1, y: shape.y1 } : { x: shape.x2, y: shape.y2 };
        make = (dx, dy) => (end === 1 ? { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy } : { ...shape, x2: shape.x2 + dx, y2: shape.y2 + dy });
      } else {
        // 端の囲いの左の角は、ここでは動かさない（edgePull で外へ引く）。
        const ccx = shape.edge ? 1 : q % 2;
        const ccy = Math.floor(q / 2) % 2;
        point = { x: shape.x + ccx * shape.w, y: shape.y + ccy * shape.h };
        make = (dx, dy) => ({
          ...shape,
          x: ccx ? shape.x : shape.x + dx,
          y: ccy ? shape.y : shape.y + dy,
          w: ccx ? shape.w + dx : shape.w - dx,
          h: ccy ? shape.h + dy : shape.h - dy,
        });
      }
      // s を 4 で割った余りが 3 なら、つまみを横にちょうど画面の 3px だけ動かす（動かしたことになる、いちばん小さい動き）。
      const exact = s % 4 === 3 && step.op === "reshape";
      const dx = exact ? ([3 / zoom, -3 / zoom].find((d) => fits(make(d, 0), zoom)) ?? 0) : fitDelta((d) => make(d, 0), sign(r) * (10 + (s % 16)), zoom);
      const dy = exact ? 0 : fitDelta((d) => make(dx, d), sign(s) * (r % 26), zoom);
      const to = { x: point.x + dx, y: point.y + dy };
      if (step.op === "reshapeBack") {
        return result(["handle moved back"], [at("press", point), at("move", to), at("move", point), at("release", point), ESC], "noop");
      }
      if (moves(dx, dy, zoom)) set(i, make(dx, dy));
      return result([exact && dx !== 0 ? "reshape by 3px" : "reshape"], [at("press", point), at("move", to), FRAME, at("release", to), ESC]);
    }
    case "edgePull": {
      // 画像の左端にある囲いを、外へ引く。端より外へは出ないので、形も場所も変わらない。
      const edges = state.shapes.filter((x): x is Rect => x.kind === "rect" && x.edge);
      if (!edges.length) {
        const column0 = cells.filter((c) => c % COLS === 0);
        if (column0.length) return plan(state, { op: "draw", p: cells.indexOf(column0[p % column0.length]), q: 2, r, s }, zoom);
        return plan(state, { ...step, op: "nudge" }, zoom);
      }
      const shape = pick(edges);
      if (q % 2 === 0) {
        // 図形ごと引く（つかんだ場所が端にあるので、外へは行かない）。
        const g = grabOf(shape);
        const out = { x: -20, y: g.y };
        return result(["edge shape pulled out"], [at("press", g), at("move", out), at("release", out), ESC], "noop");
      }
      // 左の角のつまみを引く（つまみは画像の外へ出ない）。
      const corner = { x: 0, y: shape.y + (Math.floor(q / 2) % 2) * shape.h };
      const out = { x: -20, y: corner.y };
      return result(["edge handle pulled out"], [at("press", corner), at("move", out), at("release", out), ESC], "noop");
    }
    case "recolor": {
      if (!n) return fallback();
      const shape = pick(state.shapes);
      const color = r % 6;
      // 色を選ぶと、次に描く色も替わる。選んでいる図形の色が替わる（同じ色なら変わらない）。
      state.color = color;
      set(indexOf(shape), { ...shape, color });
      const digit = String(color + 1);
      return result([shape.color === color ? "same color" : "recolor"], [...click(grabOf(shape)), key(digit, "Digit" + digit, { acts: true }), ESC]);
    }
    case "resize": {
      if (!n) return fallback();
      const shape = pick(state.shapes);
      const size = r % 3;
      state.size = size;
      const next: Shape = shape.kind === "text" ? { ...shape, px: FONTS[size] } : { ...shape, size };
      set(indexOf(shape), next);
      return result([same(next, shape) ? "same size" : "resize"], [...click(grabOf(shape)), { t: "click", id: `size-${size + 1}` }, ESC]);
    }
    case "textAdd": {
      if (!cells.length) return plan(state, { ...step, op: "nudge" }, zoom);
      const cell = cells[p % cells.length];
      const { cx, cy } = origin(cell);
      const typed = TEXTS[q % TEXTS.length];
      const px = FONTS[state.size];
      const point = { x: cx + 40 + (r % 21), y: cy + 100 };
      const text = typed.replace(/\s+$/, "");
      state.tool = "text";
      // 押した場所が1行目の縦の中央。末尾の空白は落ち、空白だけなら何も入らない（editor.test.tsx:558, :631）。
      if (text.trim()) state.shapes = [...state.shapes, { kind: "text", cell, x: point.x, y: point.y - (px * LINE) / 2 / zoom, text, color: state.color, px }];
      const typingPeek: Peek = {
        editing: true,
        selected: null,
        canUndo: state.past.length > 0,
        box: { x: point.x, top: point.y - (px * LINE) / 2 / zoom, px, color: state.color },
      };
      return {
        ...result([text.trim() ? "add text" : "add blank text"], [key("t", "KeyT"), ...click(point), { t: "write", text: typed }, { t: "peek" }, key("Enter", "Enter")]),
        peek: typingPeek,
      };
    }
    case "retype": {
      const texts = state.shapes.filter((x): x is Text => x.kind === "text");
      if (!texts.length) return plan(state, { ...step, op: "textAdd" }, zoom);
      const shape = pick(texts);
      const which = indexOf(shape);
      const typed = TEXTS[r % TEXTS.length];
      const text = typed.replace(/\s+$/, "");
      // 全部消して確定すると消え、変えずに確定すると何も変わらない（editor.test.tsx:1409, :1423）。
      if (!text.trim()) state.shapes = state.shapes.filter((x) => x !== shape);
      else set(indexOf(shape), { ...shape, text });
      const label = !text.trim() ? "retype to blank" : text === shape.text ? "retype unchanged" : "retype";
      return { ...result([label], [at("dbl", grabOf(shape)), { t: "write", text: typed }, { t: "peek" }, key("Enter", "Enter")]),
        peek: { editing: true, selected: null, canUndo: state.past.length > 0, box: { x: shape.x, top: shape.y, px: shape.px, color: shape.color }, which },
      };
    }
    case "textStep": {
      const texts = state.shapes.filter((x): x is Text => x.kind === "text");
      if (!texts.length) return plan(state, { ...step, op: "textAdd" }, zoom);
      const shape = pick(texts);
      const grow = q % 2 === 1 && shape.px < TEXT_MAX_PX;
      const px = stepped(shape.px, grow ? 1 : -1);
      set(indexOf(shape), { ...shape, px });
      const press = stepKey(grow, s);
      return result([px === shape.px ? "text step at the end" : "text step"], [...click(grabOf(shape)), press, ESC]);
    }
    case "delete": {
      if (!n) return fallback();
      const shape = pick(state.shapes);
      state.shapes = state.shapes.filter((x) => x !== shape);
      return result(["delete"], [...click(grabOf(shape)), key("Backspace", "Backspace", { acts: true })]);
    }
    case "undo": {
      // ⌘Z、帯のボタン、何も選んでいないときの ⌫（editor.test.tsx:1571）。どれも同じ取り消し。
      const how = q % 3;
      const command: Command = how === 0 ? key("z", "KeyZ", { meta: true }) : how === 1 ? { t: "click", id: "undo" } : key("Backspace", "Backspace");
      const labels = [how === 0 ? "undo" : how === 1 ? "undo via button" : "undo via backspace"];
      undoOnce(labels);
      return result(labels, [command], "undo");
    }
    case "redo": {
      const button = q % 2 === 1;
      const command: Command = button ? { t: "click", id: "redo" } : key("z", "KeyZ", { meta: true, shift: true });
      const labels = [button ? "redo via button" : "redo"];
      redoOnce(labels);
      return result(labels, [command], "redo");
    }
    case "typeUndo": {
      if (!cells.length) return plan(state, { ...step, op: "nudge" }, zoom);
      const typing = startTyping(TEXTS[s % TEXTS.length]);
      const how = q % 4;
      if (how < 2) {
        // 打っているあいだの ⌘Z・⇧⌘Z は入力欄に任せ、注釈と取り消しの履歴は変えない（editor.test.tsx「打っているあいだは、道具・色・
        // 取り消し・コピーのキーを入力欄に任せる」）。そのあと ↵ で確定する。
        if (typing.label) state.shapes = [...state.shapes, typing.label];
        const press = key("z", "KeyZ", { meta: true, shift: how === 1 });
        return result([how === 0 ? "undo key while typing" : "redo key while typing"], [...typing.commands, press, key("Enter", "Enter")]);
      }
      const undo = how === 2;
      const labels = [undo ? "undo via button while typing" : "redo via button while typing"];
      const button: Command = { t: "click", id: undo ? "undo" : "redo" };
      if (!(undo ? state.past.length : state.future.length)) {
        // 押せないボタンは何もしない。打ちかけは esc で捨てる。
        labels.push(undo ? "nothing to undo" : "nothing to redo");
        return result(labels, [...typing.commands, button, ESC], "noop");
      }
      // 押せるボタンは、打った文字を確定してから取り消す・やり直す（↵ やコピーのボタンと同じく、打ちかけを確定する）。
      // 確定は見た目を変える操作なので、戻り先に積まれ、進み先を捨てる。
      const commit = typing.label !== null;
      if (typing.label) {
        if (state.future.length) labels.push("redo discarded by a change");
        state.past = [...state.past, state.shapes];
        state.future = [];
        state.shapes = [...state.shapes, typing.label];
        labels.push("typing committed by the button");
      }
      if (undo) undoOnce(labels);
      else redoOnce(labels);
      return { commands: [...typing.commands, button], effect: undo ? "undo" : "redo", labels, commit };
    }
    case "typeStyle": {
      // 打っている途中（q が偶数なら新しく打つ、奇数なら置いたテキストを打ち直す）に、帯の色のボタン・太さのボタン・⌘+・⌘− の
      // どれか（q / 2 を 4 で割った余り）で、打っている文字の色や大きさを替えてから、↵ で確定する。
      // 色と太さのボタンは、次に描く色・太さも替える。打っているあいだは、選んでいる図形はない（editor.test.tsx「打ち直している途中で
      // 色や大きさを替えると、そのテキストの色と大きさが変わる」「打っている途中に押すと、打っている文字が1段ずつ大きく・小さくなる」）。
      const texts = state.shapes.filter((x): x is Text => x.kind === "text");
      const retyping = q % 2 === 1 && texts.length > 0;
      if (!retyping && !cells.length) return plan(state, { ...step, op: "nudge" }, zoom);
      const how = Math.floor(q / 2) % 4;
      const typed = TEXTS[s % TEXTS.length];
      const text = typed.replace(/\s+$/, "");
      const target = retyping ? pick(texts) : null;
      const typing = retyping ? null : startTyping(typed);
      const before = target ? target.px : FONTS[state.size];
      let px = before;
      let color = target ? target.color : state.color;
      let press: Command;
      if (how === 0) {
        color = r % 6;
        state.color = color;
        press = { t: "click", id: `color-${color + 1}` };
      } else if (how === 1) {
        state.size = r % 3;
        px = FONTS[state.size];
        press = { t: "click", id: `size-${state.size + 1}` };
      } else {
        // ⌘+ は、マスに収まる大きさまで。いちばん大きいときは ⌘− にする。
        const grow = how === 2 && before < TEXT_MAX_PX;
        px = stepped(before, grow ? 1 : -1);
        press = stepKey(grow, s);
      }
      const what = how === 0 ? "color" : how === 1 ? "size" : "text step";
      const canUndo = state.past.length > 0;
      const labels = [`${what} while ${retyping ? "retyping" : "typing"}`];
      if (target) {
        const which = indexOf(target);
        // 打ち直しは、1行目の上端を動かさない。全部消して確定すると消える。
        if (!text.trim()) state.shapes = state.shapes.filter((x) => x !== target);
        else set(indexOf(target), { ...target, text, color, px });
        const box = { x: target.x, top: target.y, px, color };
        return { ...result(labels, [at("dbl", grabOf(target)), { t: "write", text: typed }, press, { t: "peek" }, key("Enter", "Enter")]), peek: { editing: true, selected: null, canUndo, box, which } };
      }
      // 新しく打つ文字は、押した場所が1行目の縦の中央のまま。
      const label = typing!.label;
      const top = typing!.point.y - (px * LINE) / 2 / zoom;
      if (label) state.shapes = [...state.shapes, { ...label, color, px, y: top }];
      const box = { x: typing!.point.x, top, px, color };
      return { ...result(labels, [...typing!.commands, press, { t: "peek" }, key("Enter", "Enter")]), peek: { editing: true, selected: null, canUndo, box } };
    }
    case "escDraw": {
      // 矢印か囲いを引いている途中で esc を押してから離す。引くのをやめるだけで、何も描かず、閉じない（editor.test.tsx「引いている途中の
      // esc は、引くのをやめるだけで、閉じない」）。
      if (!cells.length) return plan(state, { ...step, op: "nudge" }, zoom);
      const { cx, cy } = origin(cells[p % cells.length]);
      const tool = q % 2 ? key("r", "KeyR") : key("a", "KeyA");
      state.tool = q % 2 ? "rect" : "arrow";
      const a = { x: cx + 50, y: cy + 50 };
      const b = { x: cx + 150, y: cy + 140 };
      return result(["esc while drawing"], [tool, at("press", a), at("move", b), ESC, at("release", b)], "noop");
    }
    case "escDrag": {
      // 図形かつまみを動かしている途中で esc を押してから離す。元の場所・形に戻すだけで、閉じない（editor.test.tsx「動かしている途中の
      // esc は、元の場所に戻すだけで、閉じない」「変えている途中の esc は、元の形に戻すだけで、閉じない」）。
      if (!n) return fallback();
      const shape = pick(state.shapes);
      const handled = q % 2 === 1 && shape.kind !== "text";
      const from = handled ? (shape.kind === "arrow" ? { x: shape.x2, y: shape.y2 } : { x: shape.x + shape.w, y: shape.y + shape.h }) : grabOf(shape);
      const to = { x: from.x + sign(r) * (10 + (s % 30)), y: from.y + sign(s) * (r % 30) };
      return result([handled ? "esc while reshaping" : "esc while dragging"], [at("press", from), at("move", to), ESC, at("release", to)], "noop");
    }
    case "escType": {
      // 打っている途中で esc を押す。打ちかけを捨てるだけで、閉じない（editor.test.tsx「esc は入力をやめるだけで、閉じない。打った文字は残さない」）。
      if (!cells.length) return plan(state, { ...step, op: "nudge" }, zoom);
      return result(["esc while typing"], [...startTyping(TEXTS[s % TEXTS.length]).commands, ESC], "noop");
    }
    case "escRetype": {
      // 打ち直している途中で esc を押す。元の文字に戻すだけで、閉じない（editor.test.tsx「esc は打ち直すのをやめて、元の文字に戻す」）。
      const texts = state.shapes.filter((x): x is Text => x.kind === "text");
      if (!texts.length) return plan(state, { ...step, op: "escType" }, zoom);
      const shape = pick(texts);
      return result(["esc while retyping"], [at("dbl", grabOf(shape)), { t: "write", text: TEXTS[r % TEXTS.length] }, ESC], "noop");
    }
    case "pick": {
      // 何も選んでいないときに、帯の道具・色・太さのボタンを押す。注釈は変わらない（editor.test.tsx「ボタンを押すと、道具・色・太さが替わる」）。
      const how = q % 3;
      if (how === 0) {
        state.tool = TOOL_IDS[r % 3];
        return result(["tool button"], [{ t: "click", id: `tool-${state.tool}` }], "noop");
      }
      if (how === 1) {
        state.color = r % 6;
        return result(["color button"], [{ t: "click", id: `color-${state.color + 1}` }], "noop");
      }
      state.size = r % 3;
      return result(["size button"], [{ t: "click", id: `size-${state.size + 1}` }], "noop");
    }
    case "select": {
      // 図形をクリックして選び、帯の案内を読んでから、esc で選ぶのをやめる。注釈は変わらない。
      if (!n) return fallback();
      const shape = pick(state.shapes);
      const selected = shape.kind === "text" ? "text" : "shape";
      return {
        ...result([selected === "text" ? "select a text" : "select a shape"], [...click(grabOf(shape)), { t: "peek" }, ESC], "noop"),
        peek: { editing: false, selected, canUndo: state.past.length > 0, which: indexOf(shape) },
      };
    }
    case "modKey": {
      // 効く組み合わせのほかの修飾キーといっしょにキーを押す。何も起きない（図形を選んでいれば、選んだまま）。
      // editor.test.tsx「修飾キーを押しているときと、色のない数字では替えない」「⌃Z や ⌥⌘Z、修飾キーつきの ⌫ では取り消さない」
      // 「押しっぱなしの ↵ と、⇧ などの修飾キーつきの ↵・C ではコピーしない」。
      const [plainKey, code, shiftedKey, combos] = FREE_KEYS[q % FREE_KEYS.length];
      const mods = combos[r % combos.length];
      const pressed = key(mods.shift ? shiftedKey : plainKey, code, { ...mods, free: true });
      if (s % 2 === 1 && n) {
        const shape = pick(state.shapes);
        const selected = shape.kind === "text" ? "text" : "shape";
        return {
          ...result(["modifier key on a selection"], [...click(grabOf(shape)), pressed, { t: "peek" }, ESC], "noop"),
          peek: { editing: false, selected, canUndo: state.past.length > 0, which: indexOf(shape) },
        };
      }
      return result(["modifier key"], [pressed], "noop");
    }
    case "undoPicked": {
      // 図形を選んだまま、⌘Z か ⇧⌘Z を押す。取り消すかやり直すと、選ぶのをやめる（editor.test.tsx「取り消すと、選ぶのをやめる」）。
      // やり直せるものがなければ、何も起きず、選んだまま（esc で選ぶのをやめる）。
      if (!n) return fallback();
      const shape = pick(state.shapes);
      const redo = q % 2 === 1;
      const stays = redo && !state.future.length;
      const which = indexOf(shape);
      const labels = [redo ? "redo while picked" : "undo while picked"];
      if (redo) redoOnce(labels);
      else undoOnce(labels);
      const canUndo = state.past.length > 0;
      const commands = [...click(grabOf(shape)), key("z", "KeyZ", { meta: true, shift: redo, acts: true }), { t: "peek" } as Command, ...(stays ? [ESC] : [])];
      const peek: Peek = stays ? { editing: false, selected: shape.kind === "text" ? "text" : "shape", canUndo, which } : { editing: false, selected: null, canUndo };
      return { ...result(labels, commands, redo ? "redo" : "undo"), peek };
    }
    case "beside": {
      // 囲いの線のすぐ脇で押して、すぐ離す。q が偶数なら、つかめる所で押して、つかめない所で離す（画面で 2px なので動かない）。
      // 奇数なら、つかめない所で押して、つかめる所で離す（画面で 3px なので描かない）。どちらも、マウスの下にあるものだけが変わる。
      const rects = state.shapes.filter((x): x is Rect => x.kind === "rect");
      if (!rects.length) return plan(state, { ...step, op: "draw", q: 1 }, zoom);
      const shape = pick(rects);
      const reach = STROKES[shape.size] / 2 + REACH;
      const off = (d: number) => ({ x: shape.x + (reach + d) / zoom, y: shape.y + shape.h / 2 });
      if (q % 2 === 0) return result(["slipped off a shape"], [at("press", off(-1)), at("move", off(1)), at("release", off(1)), ESC], "noop");
      state.tool = "arrow";
      return result(["slipped onto a shape"], [key("a", "KeyA"), at("press", off(1)), at("move", off(-2)), at("release", off(-2))], "noop");
    }
    case "typeOver": {
      // 文字を打っている途中に、置いた図形（あればつまみ）の上へマウスを動かしてから、esc でやめる。
      if (!n || !cells.length) return fallback();
      const shape = pick(state.shapes);
      const canUndo = state.past.length > 0;
      const typing = startTyping(TEXTS[s % TEXTS.length]);
      const px = FONTS[state.size];
      const over = shape.kind === "rect" ? { x: shape.x + shape.w, y: shape.y + shape.h } : shape.kind === "arrow" ? { x: shape.x2, y: shape.y2 } : grabOf(shape);
      const box = { x: typing.point.x, top: typing.point.y - (px * LINE) / 2 / zoom, px, color: state.color };
      return { ...result(["mouse over a shape while typing"], [...typing.commands, at("move", over), { t: "peek" }, ESC], "noop"), peek: { editing: true, selected: null, canUndo, box } };
    }
    case "stepNothing": {
      // 矢印か囲いを選んでいるとき（q が偶数）と、何も選んでいないときの ⌘+ / ⌘−。何も変わらない（editor.test.tsx「矢印や囲いを
      // 選んでいるとき、何も選んでいないときは、何も変えない」）。
      const press = stepKey(r % 2 === 1, s);
      const others = state.shapes.filter((x) => x.kind !== "text");
      if (q % 2 === 0 && others.length) return result(["text step on a shape"], [...click(grabOf(pick(others))), press, ESC], "noop");
      return result(["text step on nothing"], [press], "noop");
    }
    case "typeKeys": {
      // 打っている途中に、道具のキー（A・R・T）と色のキー（1〜6）を押してから ↵ で確定する。キーは入力欄のもので、帯は替わらない
      // （editor.test.tsx「打っているあいだは、道具・色・取り消し・コピーのキーを入力欄に任せる」）。
      if (!cells.length) return plan(state, { ...step, op: "nudge" }, zoom);
      const typing = startTyping(TEXTS[s % TEXTS.length]);
      const letter = TOOL_KEYS[r % 3];
      const digit = String((q % 6) + 1);
      if (typing.label) state.shapes = [...state.shapes, typing.label];
      return result(["tool and color keys while typing"], [...typing.commands, key(letter.toLowerCase(), "Key" + letter), key(digit, "Digit" + digit), key("Enter", "Enter")]);
    }
    case "next": {
      // Go から次の画像が届く。注釈と取り消しの履歴を捨て、打ちかけも捨てる。道具・色・太さはそのまま（editor.test.tsx
      // 「Go から次の画像が届いたら、それに替えて、注釈と取り消しの履歴を捨てる」「文字を打っている途中で次の画像が届いたら、打ちかけを捨てる」）。
      const typing = q % 2 === 1 && cells.length ? startTyping(TEXTS[s % TEXTS.length]) : null;
      state.shapes = [];
      state.past = [];
      state.future = [];
      return result([typing ? "next image while typing" : "next image"], [...(typing?.commands ?? []), { t: "next" }], "reset");
    }
  }
}

// ── モデル ───────────────────────────────────────────────

// チェックポイントの番号。0 は開いた直後、k は k 番目の操作のあと。
// equals は、そのチェックポイントの見た目が、どのチェックポイントの見た目と同じであるべきか（change の操作では null）。
// differsFrom は、change の操作で、見た目が変わっているべき元のチェックポイント（ほかでは null）。
// adds は、ボタンで確定した文字の見た目が初めて出たとき、その見た目がどのチェックポイントの見た目にテキストを1つ足したものか。
export type Expected = { effect: Effect; equals: number | null; differsFrom: number | null; adds: number | null; canUndo: boolean; canRedo: boolean };

// 見た目そのものは予測しない。取り消しの法則が言うのは「どの時点の見た目に戻るか」と「ボタンが押せるか」なので、
// 戻り先と進み先を、チェックポイントの番号の積み上げで持つ（本番の、図形の一覧の積み上げに当たる）。
// 見た目には番号をつける。画面に出た見た目は、最初に出たチェックポイントの番号で呼ぶ。打っていた文字をボタンで確定した見た目は、
// 画面に出ないまま積まれるので、仮の番号（-k）で持ち、あとでやり直して初めて出たときに、そのチェックポイントを覚える。
export function expectations(planned: Planned[]): Expected[] {
  let current = 0;
  let past: number[] = [];
  let future: number[] = [];
  const shown = new Map<number, number>([[0, 0]]);
  // 仮の番号の見た目が、どのチェックポイントの見た目に、打った文字を足したものか。
  const typedOn = new Map<number, number>();
  return planned.map((step, i) => {
    const k = i + 1;
    const from = current;
    if (step.commit) {
      typedOn.set(-k, k - 1);
      past = [...past, current];
      future = [];
      current = -k;
    }
    if (step.effect === "reset") {
      past = [];
      future = [];
      current = 0;
    } else if (step.effect === "change") {
      past = [...past, from];
      future = [];
      current = k;
    } else if (step.effect === "undo" && past.length) {
      future = [...future, current];
      current = past[past.length - 1];
      past = past.slice(0, -1);
    } else if (step.effect === "redo" && future.length) {
      past = [...past, current];
      current = future[future.length - 1];
      future = future.slice(0, -1);
    }
    const flags = { canUndo: past.length > 0, canRedo: future.length > 0 };
    // 何も起きなければ、ひとつ前のまま。取り消し・やり直し・次の画像で戻った先は、その見た目が出ていたチェックポイント。
    // 見た目を変える操作と、初めて画面に出る見た目は、ひとつ前と違うべき。
    if (step.effect === "change") shown.set(k, k);
    if (current === from && step.effect !== "change") return { effect: step.effect, equals: k - 1, differsFrom: null, adds: null, ...flags };
    const seenAt = shown.get(current);
    if (step.effect !== "change" && seenAt !== undefined) return { effect: step.effect, equals: seenAt, differsFrom: null, adds: null, ...flags };
    shown.set(current, k);
    return { effect: step.effect, equals: null, differsFrom: k - 1, adds: typedOn.get(current) ?? null, ...flags };
  });
}

// ── 図形の一覧のモデル（操作の結果の法則） ───────────────────────────

// 画面に見えるべき図形。座標は画像のピクセル。色は COLORS の番号、size は帯の太さの番号（囲いだけ）。
// 文字の size は画像のピクセルでの大きさ（画面の大きさ ÷ 表示の倍率）。y はベースラインで、1行目の上端から大きさの
// 1.3 / 2 + 0.4 倍下（テストの canvas の代わりは、文字の上端をベースラインから大きさの 0.9 倍としている。editor.test.tsx:551, :1700）。
export type View =
  | { kind: "path"; tail: [number, number]; tip: [number, number]; color: number }
  | { kind: "rect"; x: number; y: number; w: number; h: number; color: number; size: number }
  | { kind: "text"; text: string; x: number; y: number; color: number; size: number };

export function viewOf(shape: Shape, zoom: number): View {
  if (shape.kind === "arrow") return { kind: "path", tail: [shape.x1, shape.y1], tip: [shape.x2, shape.y2], color: shape.color };
  if (shape.kind === "rect") return { kind: "rect", x: shape.x, y: shape.y, w: shape.w, h: shape.h, color: shape.color, size: shape.size };
  const size = shape.px / zoom;
  return { kind: "text", text: shape.text, x: shape.x, y: shape.y + size * (LINE / 2 + 0.4), color: shape.color, size };
}

// チェックポイントごとの、見えるべき図形（0 は開いた直後で、何もない）。
export const viewsOf = (planned: Planned[], zoom: number): View[][] => [[], ...planned.map((p) => (p.shapes ?? []).map((s) => viewOf(s, zoom)))];

// 並びに現れる場面の名前（到達の数を数える）。
export const LABELS = [
  "draw",
  "draw at the edge",
  "click on empty",
  "tiny drag",
  "nudge",
  "move",
  "moved back",
  "reshape",
  "handle moved back",
  "edge shape pulled out",
  "edge handle pulled out",
  "recolor",
  "same color",
  "resize",
  "same size",
  "add text",
  "add blank text",
  "retype",
  "retype unchanged",
  "retype to blank",
  "text step",
  "text step at the end",
  "delete",
  "undo",
  "undo via button",
  "undo via backspace",
  "nothing to undo",
  "redo",
  "redo via button",
  "nothing to redo",
  "no-op while redo is pending",
  "redo discarded by a change",
  "undo key while typing",
  "redo key while typing",
  "undo via button while typing",
  "redo via button while typing",
  "typing committed by the button",
  "next image",
  "next image while typing",
  "nudge by 3px",
  "reshape by 3px",
  "color while typing",
  "size while typing",
  "text step while typing",
  "color while retyping",
  "size while retyping",
  "text step while retyping",
  "esc while drawing",
  "esc while dragging",
  "esc while reshaping",
  "esc while typing",
  "esc while retyping",
  "closed by enter",
  "closed by command C",
  "closed by menu copy",
  "closed by copy button",
  "closed by esc",
  "closed by held enter",
  "closed by failed copy",
  "tool button",
  "color button",
  "size button",
  "tool and color keys while typing",
  "select a shape",
  "select a text",
  "modifier key",
  "modifier key on a selection",
  "undo while picked",
  "redo while picked",
  "slipped off a shape",
  "slipped onto a shape",
  "mouse over a shape while typing",
  "text step on a shape",
  "text step on nothing",
] as const;

export const IMAGE = { width: W, height: H, edge: EDGE };
const TOOL_KEYS = ["A", "R", "T"];
