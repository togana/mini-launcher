// 画像に入れる注釈。座標と太さは、すべて画像のピクセルで持つ（画面に縮めて出していても変わらない）。
// 矢印は根元（x1・y1）から先（x2・y2）へ、囲いは向かい合う 2 つの角（どちらが左上とは限らない）。
type Line = { x1: number; y1: number; x2: number; y2: number; color: string; width: number };
export type Arrow = { kind: "arrow" } & Line;
export type Box = { kind: "rect" } & Line;
// x・y は、1行目の左上。
export type Label = { kind: "text"; x: number; y: number; text: string; color: string; size: number };
export type Shape = Arrow | Box | Label;

export const FONT_FAMILY = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans CJK JP", sans-serif';
export const FONT_WEIGHT = 700;
export const LINE_HEIGHT = 1.3;
export const fontOf = (size: number) => `${FONT_WEIGHT} ${size}px ${FONT_FAMILY}`;
// 文字の縁取りの太さ（文字の大きさに対する割合）。
export const OUTLINE = 0.14;
const OVERHANG = 10;
// a が limit を超えていれば正、足りなければ負、ちょうどなら 0。
// 割り切れない倍率（0.37 など）では計算に端数が付くので、落としてから比べる。落とさないと、ちょうどの所が、できたりできなかったりする。
export const excess = (a: number, limit: number) => Math.round((a - limit) * 1e6);

// 帯の色のうち、明るいもの。帯に明るい色を足したら、ここにも足す。
const BRIGHT = ["#ffcc00", "#ffffff"];
// 明るい色の文字には暗い縁を、暗い色の文字には白い縁を付けて、どんな背景でも読めるようにする。
export const outlineOf = (color: string) => (BRIGHT.includes(color) ? "rgba(0, 0, 0, 0.75)" : "#ffffff");

function shadow(ctx: CanvasRenderingContext2D, width: number) {
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = width * 0.8;
  ctx.shadowOffsetY = width * 0.25;
}

// 矢印の形。head は矢じりの長さ、wing は矢じりの幅の半分、shaft は軸の（矢じり側の）太さの半分。
function arrowGeometry(a: Arrow) {
  const length = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
  const head = Math.min(length * 0.6, a.width * 4.5);
  const wing = head * 0.5;
  return { length, ux: (a.x2 - a.x1) / length, uy: (a.y2 - a.y1) / length, head, wing, shaft: Math.min(a.width / 2, wing * 0.45) };
}

function drawArrow(ctx: CanvasRenderingContext2D, a: Arrow) {
  const { length, ux, uy, head, wing, shaft } = arrowGeometry(a);
  // 根元から先へ d 進み、左へ o ずれた点。
  const at = (d: number, o: number) => [a.x1 + ux * d - uy * o, a.y1 + uy * d + ux * o] as const;

  const neck = length - head * 0.82;
  const tail = shaft * 0.3;
  const outline = [at(0, tail), at(neck, shaft), at(length - head, wing), at(length, 0), at(length - head, -wing), at(neck, -shaft), at(0, -tail)];

  ctx.beginPath();
  outline.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = ctx.strokeStyle = a.color;
  ctx.lineJoin = "round";
  ctx.lineWidth = a.width * 0.3;
  shadow(ctx, a.width);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.stroke();
}

function drawBox(ctx: CanvasRenderingContext2D, b: Box) {
  ctx.strokeStyle = b.color;
  ctx.lineJoin = "round";
  ctx.lineWidth = b.width;
  shadow(ctx, b.width);
  ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
}

function drawLabel(ctx: CanvasRenderingContext2D, t: Label) {
  ctx.font = fontOf(t.size);
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  ctx.lineWidth = t.size * OUTLINE * 2;
  ctx.strokeStyle = outlineOf(t.color);
  ctx.fillStyle = t.color;
  // CSS の行と同じ位置に出す（入力欄で見えていた場所から動かないように）。
  const metrics = ctx.measureText("あ");
  const ascent = metrics.fontBoundingBoxAscent ?? t.size * 0.88;
  const descent = metrics.fontBoundingBoxDescent ?? t.size * 0.12;
  const line = t.size * LINE_HEIGHT;
  const first = t.y + (line - (ascent + descent)) / 2 + ascent;
  // 画像の外の行は描かない。積み重なる記号は行からはみ出すので、外の行も OVERHANG 行までは描く。
  const start = Math.max(0, Math.floor(-t.y / line) - OVERHANG);
  const end = Math.max(0, Math.ceil((ctx.canvas.height - t.y) / line) + OVERHANG);
  const lines = t.text.split("\n").slice(start, end);
  lines.forEach((text, i) => ctx.strokeText(text, t.x, first + (start + i) * line));
  lines.forEach((text, i) => ctx.fillText(text, t.x, first + (start + i) * line));
}

export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape) {
  ctx.save();
  if (shape.kind === "arrow") drawArrow(ctx, shape);
  else if (shape.kind === "rect") drawBox(ctx, shape);
  else drawLabel(ctx, shape);
  ctx.restore();
}

// 図形を dx・dy だけ動かしたもの。テキストの大きさは変わらないので、測ってあれば引き継ぐ（引くあいだ、コマごとに測り直さない）。
export function moved(shape: Shape, dx: number, dy: number): Shape {
  if (shape.kind === "text") {
    const label = { ...shape, x: shape.x + dx, y: shape.y + dy };
    extents.set(label, extents.get(shape));
    return label;
  }
  return { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy, x2: shape.x2 + dx, y2: shape.y2 + dy };
}

// 形を変えるためのつまみ。どの点の x と、どの点の y を動かすか。矢印は根元と先、囲いは四隅。
// テキストには無い（大きさは、打ち直すときに替える）。
export type Handle = { x: "x1" | "x2"; y: "y1" | "y2" };

const FIRST: Handle = { x: "x1", y: "y1" };
const SECOND: Handle = { x: "x2", y: "y2" };
const ENDS = [FIRST, SECOND];
const CORNERS: Handle[] = [FIRST, { x: "x2", y: "y1" }, { x: "x1", y: "y2" }, SECOND];
const handlesOf = (shape: Arrow | Box) => (shape.kind === "arrow" ? ENDS : CORNERS);

// 囲いの角が、見た目で左上か右下（\ の向き）にあるか。カーソルの向きを決める。
export function backslash(box: Box, { x, y }: Handle) {
  const left = box[x] === Math.min(box.x1, box.x2);
  const top = box[y] === Math.min(box.y1, box.y2);
  return left === top;
}

// つまみを描く。r は画像のピクセルでの半径。
export function drawHandles(ctx: CanvasRenderingContext2D, shape: Arrow | Box, r: number) {
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
  ctx.lineWidth = r * 0.35;
  for (const { x, y } of handlesOf(shape)) {
    ctx.beginPath();
    ctx.arc(shape[x], shape[y], r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

// 選んでいるテキストの印。文字のまわりの点線。r は画像のピクセルでのつまみの半径。
export function drawFrame(ctx: CanvasRenderingContext2D, label: Label, r: number) {
  const { x1, y1, x2, y2 } = labelBox(ctx, label);
  ctx.save();
  ctx.lineWidth = r * 0.35;
  // 白と黒の点線を重ねて、どんな背景でも見えるようにする。
  ctx.setLineDash([r, r]);
  ctx.beginPath();
  ctx.rect(x1 - r, y1 - r, x2 - x1 + r * 2, y2 - y1 + r * 2);
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
  ctx.lineDashOffset = r;
  ctx.stroke();
  ctx.restore();
}

// (x, y) が、四角の辺からどれだけ外にあるか（中なら負）。
const beyond = ({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }, x: number, y: number) =>
  Math.max(Math.abs(x - (x1 + x2) / 2) - Math.abs(x2 - x1) / 2, Math.abs(y - (y1 + y2) / 2) - Math.abs(y2 - y1) / 2);

// (x, y) が矢印か囲いの線の上にあるか。slack は、線のまわりに足すつかみしろ。
// 囲いは枠の線だけをつかめる（中は、囲んだ先にある図形や、新しく描きはじめる場所として空けておく）。
function onLine(shape: Arrow | Box, x: number, y: number, slack: number) {
  if (shape.kind === "rect") return excess(Math.abs(beyond(shape, x, y)), shape.width / 2 + slack) <= 0;
  const { length, ux, uy, head, wing, shaft } = arrowGeometry(shape);
  // 根元から先へ進んだ距離と、軸からの離れ。
  const along = (x - shape.x1) * ux + (y - shape.y1) * uy;
  const off = Math.abs((y - shape.y1) * ux - (x - shape.x1) * uy);
  const half = excess(along, length - head) < 0 ? shaft : (wing * Math.max(length - along, 0)) / head;
  return excess(Math.max(-along, along - length, off - half), slack) <= 0;
}

// (x, y) でつかめるもの。図形の上でなければ undefined。handle がなければ図形ごと、あればそのつまみ（線より先につかめる）。
// reach は、つまみの中心からつかめる距離。小さな図形では、つまみが図形を覆って動かせなくならないよう、図形の大きさの 3 分の 1 までに狭める。
export function grabOf(ctx: CanvasRenderingContext2D, shape: Shape, x: number, y: number, reach: number, slack: number): { handle?: Handle } | undefined {
  if (shape.kind === "text") return excess(beyond(labelBox(ctx, shape), x, y), slack) <= 0 ? {} : undefined;
  const [w, h] = [Math.abs(shape.x2 - shape.x1), Math.abs(shape.y2 - shape.y1)];
  const radius = Math.min(reach, (shape.kind === "arrow" ? Math.hypot(w, h) : Math.min(w, h)) / 3);
  const handle = handlesOf(shape).find((one) => excess(Math.hypot(x - shape[one.x], y - shape[one.y]), radius) <= 0);
  return handle || onLine(shape, x, y, slack) ? { handle } : undefined;
}

// 入力欄の大きさを決めるための、文字の幅（いちばん長い行）。
export function textWidth(ctx: CanvasRenderingContext2D, text: string, size: number) {
  ctx.font = fontOf(size);
  return Math.max(...text.split("\n").map((line) => ctx.measureText(line).width));
}

// 置いたテキストの、幅と高さ。マウスが動くたびに要るので、一度測ったら覚えておく（図形は、変えるたびに新しく作られる）。
const extents = new WeakMap<Label, { w: number; h: number } | undefined>();

// 置いたテキストの、行の箱。
function labelBox(ctx: CanvasRenderingContext2D, label: Label) {
  const { x, y, text, size } = label;
  const extent = extents.get(label) ?? { w: textWidth(ctx, text, size), h: text.split("\n").length * size * LINE_HEIGHT };
  extents.set(label, extent);
  return { x1: x, y1: y, x2: x + extent.w, y2: y + extent.h };
}
