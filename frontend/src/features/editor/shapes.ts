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

function drawArrow(ctx: CanvasRenderingContext2D, a: Arrow) {
  const length = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
  if (length < 1) return;
  const ux = (a.x2 - a.x1) / length;
  const uy = (a.y2 - a.y1) / length;
  // 根元から先へ d 進み、左へ o ずれた点。
  const at = (d: number, o: number) => [a.x1 + ux * d - uy * o, a.y1 + uy * d + ux * o] as const;

  const head = Math.min(length * 0.6, a.width * 4.5);
  const wing = head * 0.5;
  const neck = length - head * 0.82;
  const shaft = Math.min(a.width / 2, wing * 0.45);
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
  const lines = t.text.split("\n");
  lines.forEach((text, i) => ctx.strokeText(text, t.x, first + i * line));
  lines.forEach((text, i) => ctx.fillText(text, t.x, first + i * line));
}

export function drawShape(ctx: CanvasRenderingContext2D, shape: Shape) {
  ctx.save();
  if (shape.kind === "arrow") drawArrow(ctx, shape);
  else if (shape.kind === "rect") drawBox(ctx, shape);
  else drawLabel(ctx, shape);
  ctx.restore();
}

// 入力欄の大きさを決めるための、文字の幅（いちばん長い行）。
export function textWidth(ctx: CanvasRenderingContext2D, text: string, size: number) {
  ctx.save();
  ctx.font = fontOf(size);
  const width = Math.max(...text.split("\n").map((line) => ctx.measureText(line).width));
  ctx.restore();
  return width;
}
