import { describe, expect, test, vi } from "vitest";
import { fakeCanvas } from "../../test/canvas";
import { backslash, drawShape, handleAt, hits, LINE_HEIGHT, moved, reshaped, type Arrow, type Box, type Label } from "./shapes";

// 文字の幅だけを答える canvas（1文字を、文字の大きさの半分の幅とする）。
const fake = {
  font: "",
  save() {},
  restore() {},
  measureText: (text: string) => ({ width: text.length * (parseFloat(fake.font.split(" ")[1]) / 2) }),
};
const ctx = fake as unknown as CanvasRenderingContext2D;

const SLACK = 6;
const at = (shape: Arrow | Box | Label, x: number, y: number) => hits(ctx, shape, x, y, SLACK);

describe("つかめる場所", () => {
  test("矢印は、軸と矢じりの上でつかめる", () => {
    // 左から右へ 200。太さ 10 なので、矢じりは長さ 45・幅の半分 22.5、軸の半分は 5。
    const arrow: Arrow = { kind: "arrow", x1: 100, y1: 100, x2: 300, y2: 100, color: "#ff3b30", width: 10 };

    expect(at(arrow, 150, 100)).toBe(true);
    expect(at(arrow, 150, 110)).toBe(true); // 軸の半分 5 ＋ つかみしろ 6
    expect(at(arrow, 150, 112)).toBe(false);
    expect(at(arrow, 260, 120)).toBe(true); // 矢じりの広いところ
    expect(at(arrow, 298, 120)).toBe(false); // 先のほうは細い
    expect(at(arrow, 95, 100)).toBe(true);
    expect(at(arrow, 90, 100)).toBe(false);
    expect(at(arrow, 310, 100)).toBe(false);
  });

  test("斜めの矢印も、軸からの離れで決まる", () => {
    const arrow: Arrow = { kind: "arrow", x1: 0, y1: 0, x2: 200, y2: 200, color: "#ff3b30", width: 10 };

    expect(at(arrow, 80, 80)).toBe(true);
    expect(at(arrow, 80, 110)).toBe(false);
  });

  test("囲いは枠の線だけをつかめて、中は素通しになる", () => {
    // 右下から左上へ引いた囲い（w・h が負）でも同じ。
    const box: Box = { kind: "rect", x: 300, y: 200, w: -200, h: -100, color: "#0a84ff", width: 10 };

    expect(at(box, 100, 150)).toBe(true);
    expect(at(box, 200, 200)).toBe(true);
    expect(at(box, 110, 110)).toBe(true); // 線の半分 5 ＋ つかみしろ 6 の内側
    expect(at(box, 200, 150)).toBe(false);
    expect(at(box, 112, 150)).toBe(false);
    expect(at(box, 88, 150)).toBe(false);
  });

  test("線とつかみしろで中が埋まるほど小さな囲いは、中もつかめる", () => {
    const box: Box = { kind: "rect", x: 100, y: 100, w: 12, h: 12, color: "#0a84ff", width: 4 };

    expect(at(box, 106, 106)).toBe(true);
  });

  test("テキストは、行の数ぶんの四角でつかめる", () => {
    // 1行目が4文字（幅 40）、2行。高さは 2 × 20 × 行の高さ。
    const label: Label = { kind: "text", x: 100, y: 100, text: "あいうえ\nか", color: "#34c759", size: 20 };
    const bottom = 100 + 2 * 20 * LINE_HEIGHT;

    expect(at(label, 120, 110)).toBe(true);
    expect(at(label, 135, bottom - 2)).toBe(true); // 短い2行目の右も、同じ四角のうち
    expect(at(label, 146, 110)).toBe(true);
    expect(at(label, 148, 110)).toBe(false);
    expect(at(label, 120, bottom + 8)).toBe(false);
  });
});

describe("行の多いテキスト", () => {
  const label = (y: number, size = 20): Label => ({ kind: "text", x: 0, y, text: Array.from({ length: 1000 }, (_, i) => `${i}`).join("\n"), color: "#34c759", size });

  test("マウスが動くたびに測り直さない。文字の大きさを変えたら測り直す", () => {
    const measureText = vi.fn(fake.measureText);
    const counting = { ...fake, measureText, set font(value: string) { fake.font = value; } } as unknown as CanvasRenderingContext2D;
    const shape = label(0);
    for (let x = 0; x < 50; x++) expect(hits(counting, shape, x, 5, SLACK)).toBe(x <= 30 + SLACK);
    expect(measureText).toHaveBeenCalledTimes(1000);
    // 3文字は、大きさ 20 なら幅 30、40 なら幅 60。
    expect(hits(counting, { ...shape, size: 40 }, 60, 5, SLACK)).toBe(true);
  });

  test("画像にかかる行は、記号が行からはみ出してかかるものも、すべて元の場所に描き、遠くの行は描かない", () => {
    const paper = fakeCanvas();
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 500;
    const ctx = canvas.getContext("2d")!;
    const line = 20 * LINE_HEIGHT;
    for (const y of [0, 300, -5000, -25_800, 5000, -100_000]) {
      ctx.clearRect(0, 0, 800, 500);
      drawShape(ctx, label(y));
      const drawn = paper.of(canvas).drawn().flatMap((d) => (d.kind === "text" ? [d] : []));
      // 積み重なる記号は、上下に 9 行ぶんまではみ出すことにする。
      const visible = Array.from({ length: 1000 }, (_, i) => i).filter((i) => y + (i + 10) * line > 0 && y + (i - 9) * line < 500);
      const numbers = drawn.map((d) => Number(d.text));
      expect(numbers).toEqual(expect.arrayContaining(visible));
      expect(numbers.length).toBeLessThanOrEqual(visible.length + 4);
      for (const d of drawn) {
        expect(d.y).toBeCloseTo(y + (Number(d.text) + 0.5) * line + 8); // 行の中央（上に 0.9、下に 0.1）
        expect(d.outline).toBe("#ffffff");
      }
    }
    vi.restoreAllMocks();
  });
});

describe("動かす", () => {
  test("矢印は両端が、囲いとテキストは左上が、同じだけ動く。元の図形は変えない", () => {
    const arrow: Arrow = { kind: "arrow", x1: 1, y1: 2, x2: 3, y2: 4, color: "#ff3b30", width: 5 };
    const box: Box = { kind: "rect", x: 1, y: 2, w: 30, h: 40, color: "#0a84ff", width: 5 };
    const label: Label = { kind: "text", x: 1, y: 2, text: "a", color: "#34c759", size: 16 };

    expect(moved(arrow, 10, -20)).toEqual({ ...arrow, x1: 11, y1: -18, x2: 13, y2: -16 });
    expect(moved(box, 10, -20)).toEqual({ ...box, x: 11, y: -18 });
    expect(moved(label, 10, -20)).toEqual({ ...label, x: 11, y: -18 });
    expect(arrow.x1).toBe(1);
  });
});

describe("つまみ", () => {
  const arrow: Arrow = { kind: "arrow", x1: 100, y1: 100, x2: 300, y2: 100, color: "#ff3b30", width: 10 };
  const box: Box = { kind: "rect", x: 100, y: 100, w: 200, h: 100, color: "#0a84ff", width: 10 };
  const label: Label = { kind: "text", x: 100, y: 100, text: "a", color: "#34c759", size: 20 };

  test("矢印は両端、囲いは四隅でつかめる。テキストにはない", () => {
    expect(handleAt(arrow, 97, 104, 8)).toEqual({ kind: "end", end: 1 });
    expect(handleAt(arrow, 305, 100, 8)).toEqual({ kind: "end", end: 2 });
    expect(handleAt(arrow, 200, 100, 8)).toBe(null);
    expect(handleAt(box, 300, 200, 8)).toEqual({ kind: "corner", cx: 1, cy: 1 });
    expect(handleAt(box, 102, 198, 8)).toEqual({ kind: "corner", cx: 0, cy: 1 });
    expect(handleAt(box, 200, 100, 8)).toBe(null);
    expect(handleAt(label, 100, 100, 8)).toBe(null);
  });

  test("小さな図形では、つかめる距離を図形の大きさの 3 分の 1 までに狭める", () => {
    const short: Arrow = { ...arrow, x2: 112 };
    expect(handleAt(short, 104, 100, 8)).toEqual({ kind: "end", end: 1 });
    expect(handleAt(short, 106, 100, 8)).toBe(null);
  });

  test("つまみを動かすと、その端や角だけが動き、向かいはそのまま。元の図形は変えない", () => {
    expect(reshaped(arrow, { kind: "end", end: 1 }, 10, -20)).toEqual({ ...arrow, x1: 110, y1: 80 });
    expect(reshaped(arrow, { kind: "end", end: 2 }, 10, -20)).toEqual({ ...arrow, x2: 310, y2: 80 });
    expect(reshaped(box, { kind: "corner", cx: 0, cy: 0 }, 10, -20)).toEqual({ ...box, x: 110, y: 80, w: 190, h: 120 });
    expect(reshaped(box, { kind: "corner", cx: 1, cy: 0 }, 10, -20)).toEqual({ ...box, y: 80, w: 210, h: 120 });
    expect(reshaped(box, { kind: "corner", cx: 1, cy: 1 }, 10, -20)).toEqual({ ...box, w: 210, h: 80 });
    expect(arrow.x1).toBe(100);
  });

  test("角の見た目の向き。裏返った囲いでも、見た目の左上と右下を \\ の向きにする", () => {
    expect(backslash(box, { kind: "corner", cx: 0, cy: 0 })).toBe(true);
    expect(backslash(box, { kind: "corner", cx: 1, cy: 0 })).toBe(false);
    expect(backslash({ ...box, w: -200 }, { kind: "corner", cx: 1, cy: 0 })).toBe(true);
    expect(backslash({ ...box, w: -200, h: -100 }, { kind: "corner", cx: 1, cy: 1 })).toBe(true);
  });
});
