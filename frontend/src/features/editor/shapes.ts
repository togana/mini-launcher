// 画像に入れる注釈。座標と太さは、すべて画像のピクセルで持つ（画面に縮めて出していても変わらない）。
export type Arrow = { kind: "arrow"; x1: number; y1: number; x2: number; y2: number; color: string; width: number };
export type Box = { kind: "rect"; x: number; y: number; w: number; h: number; color: string; width: number };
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

// 明るい色の文字には暗い縁を、暗い色の文字には白い縁を付けて、どんな背景でも読めるようにする。
export function outlineOf(color: string) {
  const n = parseInt(color.slice(1), 16);
  const luminance = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return luminance > 0.7 ? "rgba(0, 0, 0, 0.75)" : "#ffffff";
}

function shadow(ctx: CanvasRenderingContext2D, width: number) {
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = width * 0.8;
  ctx.shadowOffsetY = width * 0.25;
}

// 矢印の形。head は矢じりの長さ、wing は矢じりの幅の半分、shaft は軸の（矢じり側の）太さの半分。
function arrowGeometry(a: Arrow) {
  const length = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
  if (length < 1) return null;
  const head = Math.min(length * 0.6, a.width * 4.5);
  const wing = head * 0.5;
  return { length, ux: (a.x2 - a.x1) / length, uy: (a.y2 - a.y1) / length, head, wing, shaft: Math.min(a.width / 2, wing * 0.45) };
}

function drawArrow(ctx: CanvasRenderingContext2D, a: Arrow) {
  const geometry = arrowGeometry(a);
  if (!geometry) return;
  const { length, ux, uy, head, wing, shaft } = geometry;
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
  ctx.strokeRect(Math.min(b.x, b.x + b.w), Math.min(b.y, b.y + b.h), Math.abs(b.w), Math.abs(b.h));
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

// 図形を dx・dy だけ動かしたもの。
export function moved(shape: Shape, dx: number, dy: number): Shape {
  if (shape.kind === "arrow") return { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy, x2: shape.x2 + dx, y2: shape.y2 + dy };
  return { ...shape, x: shape.x + dx, y: shape.y + dy };
}

// 形を変えるためのつまみ。矢印は根元（end 1）と先（end 2）、囲いは四隅（cx・cy が 0 なら x・y の側、1 なら x + w・y + h の側）。
// テキストには無い（大きさは、打ち直すときに替える）。
export type Handle = { kind: "end"; end: 1 | 2 } | { kind: "corner"; cx: 0 | 1; cy: 0 | 1 };

// どの図形でも同じものを使うので、=== で比べられる。
const TAIL: Handle = { kind: "end", end: 1 };
const TIP: Handle = { kind: "end", end: 2 };
const CORNERS = ([0, 1] as const).flatMap((cy) => ([0, 1] as const).map((cx) => ({ kind: "corner", cx, cy }) as const));

export function handlesOf(shape: Shape): { x: number; y: number; handle: Handle }[] {
  if (shape.kind === "arrow") {
    return [
      { x: shape.x1, y: shape.y1, handle: TAIL },
      { x: shape.x2, y: shape.y2, handle: TIP },
    ];
  }
  if (shape.kind === "rect") return CORNERS.map((handle) => ({ x: shape.x + handle.cx * shape.w, y: shape.y + handle.cy * shape.h, handle }));
  return [];
}

// (x, y) にあるつまみ。reach は、つまみの中心からつかめる距離。
// 小さな図形では、つまみが図形を覆って動かせなくならないよう、図形の大きさの 3 分の 1 までに狭める。
export function handleAt(shape: Shape, x: number, y: number, reach: number): Handle | null {
  const extent =
    shape.kind === "arrow"
      ? Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1)
      : shape.kind === "rect"
        ? Math.min(Math.abs(shape.w), Math.abs(shape.h))
        : 0;
  const radius = Math.min(reach, extent / 3);
  let best: Handle | null = null;
  let nearest = radius;
  for (const point of handlesOf(shape)) {
    const distance = Math.hypot(x - point.x, y - point.y);
    if (distance <= nearest) {
      best = point.handle;
      nearest = distance;
    }
  }
  return best;
}

// つまみを dx・dy だけ動かしたもの。矢印はその端だけが、囲いはその角だけが動き、向かいの端や角はそのまま。
export function reshaped(shape: Shape, handle: Handle, dx: number, dy: number): Shape {
  if (shape.kind === "arrow" && handle.kind === "end") {
    return handle.end === 1 ? { ...shape, x1: shape.x1 + dx, y1: shape.y1 + dy } : { ...shape, x2: shape.x2 + dx, y2: shape.y2 + dy };
  }
  if (shape.kind === "rect" && handle.kind === "corner") {
    const x = handle.cx ? shape.x : shape.x + dx;
    const y = handle.cy ? shape.y : shape.y + dy;
    return { ...shape, x, y, w: handle.cx ? shape.w + dx : shape.w - dx, h: handle.cy ? shape.h + dy : shape.h - dy };
  }
  return shape;
}

// 囲いの角が、見た目で左上か右下（\ の向き）にあるか。カーソルの向きを決める。
export function backslash(shape: Shape, handle: Handle) {
  if (shape.kind !== "rect" || handle.kind !== "corner") return false;
  const left = (handle.cx === 0) === shape.w >= 0;
  const top = (handle.cy === 0) === shape.h >= 0;
  return left === top;
}

// つまみを描く。r は画像のピクセルでの半径。
export function drawHandles(ctx: CanvasRenderingContext2D, shape: Shape, r: number) {
  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
  ctx.lineWidth = r * 0.35;
  for (const { x, y } of handlesOf(shape)) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

// 選んでいる図形の印。矢印と囲いはつまみ、テキストは文字のまわりの点線。r は画像のピクセルでのつまみの半径。
export function drawSelection(ctx: CanvasRenderingContext2D, shape: Shape, r: number) {
  if (shape.kind !== "text") return drawHandles(ctx, shape, r);
  const pad = r;
  const width = labelWidth(ctx, shape) + pad * 2;
  const height = shape.text.split("\n").length * shape.size * LINE_HEIGHT + pad * 2;
  ctx.save();
  ctx.lineWidth = r * 0.35;
  // 白と黒の点線を重ねて、どんな背景でも見えるようにする。
  ctx.setLineDash([r, r]);
  for (const [color, offset] of [["#ffffff", 0], ["rgba(0, 0, 0, 0.6)", r]] as const) {
    ctx.strokeStyle = color;
    ctx.lineDashOffset = offset;
    ctx.beginPath();
    ctx.rect(shape.x - pad, shape.y - pad, width, height);
    ctx.stroke();
  }
  ctx.restore();
}

// (x, y) が図形の上にあるか。slack は、線のまわりに足すつかみしろ。
// 囲いは枠の線だけをつかめる（中は、囲んだ先にある図形や、新しく描きはじめる場所として空けておく）。
export function hits(ctx: CanvasRenderingContext2D, shape: Shape, x: number, y: number, slack: number) {
  if (shape.kind === "arrow") {
    const geometry = arrowGeometry(shape);
    if (!geometry) return false;
    const { length, ux, uy, head, wing, shaft } = geometry;
    // 根元から先へ進んだ距離と、軸からの離れ。
    const along = (x - shape.x1) * ux + (y - shape.y1) * uy;
    const off = Math.abs((y - shape.y1) * ux - (x - shape.x1) * uy);
    if (along < -slack || along > length + slack) return false;
    const half = along > length - head ? (wing * Math.max(length - along, 0)) / head : shaft;
    return off <= half + slack;
  }
  if (shape.kind === "rect") {
    const left = Math.min(shape.x, shape.x + shape.w);
    const top = Math.min(shape.y, shape.y + shape.h);
    const right = left + Math.abs(shape.w);
    const bottom = top + Math.abs(shape.h);
    const reach = shape.width / 2 + slack;
    if (x < left - reach || x > right + reach || y < top - reach || y > bottom + reach) return false;
    return !(x > left + reach && x < right - reach && y > top + reach && y < bottom - reach);
  }
  const width = labelWidth(ctx, shape);
  const height = shape.text.split("\n").length * shape.size * LINE_HEIGHT;
  return x >= shape.x - slack && x <= shape.x + width + slack && y >= shape.y - slack && y <= shape.y + height + slack;
}

// 入力欄の大きさを決めるための、文字の幅（いちばん長い行）。
export function textWidth(ctx: CanvasRenderingContext2D, text: string, size: number) {
  ctx.save();
  ctx.font = fontOf(size);
  const width = Math.max(...text.split("\n").map((line) => ctx.measureText(line).width));
  ctx.restore();
  return width;
}

// 置いたテキストの幅。マウスが動くたびに要るので、一度測ったら覚えておく（図形は、変えるたびに新しく作られる）。
const widths = new WeakMap<Label, number>();
function labelWidth(ctx: CanvasRenderingContext2D, label: Label) {
  const width = widths.get(label) ?? textWidth(ctx, label.text, label.size);
  widths.set(label, width);
  return width;
}
