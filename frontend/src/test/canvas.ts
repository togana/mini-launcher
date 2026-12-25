import { vi } from "vitest";

// canvas に描かれたもの。座標と太さは canvas のピクセル。
export type Drawn =
  | { kind: "image"; source: unknown; at: number[] }
  | { kind: "rect"; x: number; y: number; w: number; h: number; color: string; width: number }
  // 塗りつぶした多角形（矢印）。tail は描き始めと描き終わりの頂点の中点、tip はそこからいちばん遠い頂点。
  | { kind: "path"; tail: number[]; tip: number[]; color: string; width: number }
  // outline は、同じ文字を同じ所に先に縁取りしていたときの、その色。縁取りがなければ ""。
  | { kind: "text"; text: string; x: number; y: number; color: string; outline: string; size: number };

// 注釈ではない、選んだ・つかめることを示す印。knob はつまみの丸（中心と半径）、frame は点線の四角。座標は canvas のピクセル。
export type Mark = { kind: "knob"; x: number; y: number; r: number } | { kind: "frame"; x: number; y: number; w: number; h: number };

// canvas に出た 1 回ぶんの絵の具。path は、塗るか線を引くかしたときの道すじ（strokeRect・文字・画像なら空で、args に場所がある）。
// style は、そのときの色・太さ・影・点線のすべて。前に描いたものの設定が残っていれば、ここに出る。
export type Paint = { op: "fill" | "stroke" | "strokeRect" | "strokeText" | "fillText" | "drawImage"; args: unknown[]; path: { op: string; args: number[] }[]; style: Style };
const STYLE = {
  fillStyle: "#000000", strokeStyle: "#000000", lineWidth: 1, lineJoin: "miter", lineDash: [] as number[], lineDashOffset: 0,
  font: "10px sans-serif", textBaseline: "alphabetic", shadowColor: "rgba(0, 0, 0, 0)", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, globalAlpha: 1,
};
export type Style = typeof STYLE;
const PAINTS = ["fill", "stroke", "strokeRect", "strokeText", "fillText", "drawImage"];
const STEPS = ["moveTo", "lineTo", "closePath", "arc", "rect"];

type Call = { op: string; args: any[]; state: Record<string, any> };

const sizeOf = (font: string) => Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 10);

function createPaper(canvas: HTMLCanvasElement) {
  const calls: Call[] = [];
  let state: Record<string, any> = { ...STYLE };
  const saved: Record<string, any>[] = [];
  const methods: Record<string, (...args: any[]) => unknown> = {
    save: () => saved.push({ ...state }),
    restore: () => (state = saved.pop() ?? state),
    setLineDash: (dash: number[]) => void (state.lineDash = [...dash]),
    // 文字の幅は、1文字が文字の大きさの半分ということにする。
    measureText: (text: string) => {
      const size = sizeOf(state.font);
      return { width: ([...text].length * size) / 2, fontBoundingBoxAscent: size * 0.9, fontBoundingBoxDescent: size * 0.1 };
    },
  };
  // 描く命令は、そのときの色や太さと一緒に覚えるだけ。
  const ctx = new Proxy(
    {},
    {
      get: (_, name: string) =>
        name === "canvas"
          ? canvas
          : name in state
            ? state[name]
            : (...args: any[]) => {
                calls.push({ op: name, args, state: { ...state } });
                return methods[name]?.(...args);
              },
      set: (_, name: string, value) => {
        state[name] = value;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;

  return {
    ctx,
    calls,
    // いま canvas に見えているはずのもの（最後に全部消したあとに描かれたもの）を、描かれた順に返す。
    drawn(): Drawn[] {
      const from = calls.map((c) => c.op).lastIndexOf("clearRect") + 1;
      const out: Drawn[] = [];
      let points: number[][] = [];
      const outlined = new Map<string, string>();
      for (const { op, args, state } of calls.slice(from)) {
        if (op === "beginPath") points = [];
        else if (op === "moveTo" || op === "lineTo") points.push(args);
        else if (op === "drawImage") out.push({ kind: "image", source: args[0], at: args.slice(1) });
        else if (op === "strokeRect") {
          // 幅や高さが負なら、反対側へ引いた同じ四角になる。
          const [x, y, w, h] = args;
          out.push({ kind: "rect", x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h), color: state.strokeStyle, width: state.lineWidth });
        } else if (op === "fill" && points.length) {
          const last = points[points.length - 1];
          const tail = [(points[0][0] + last[0]) / 2, (points[0][1] + last[1]) / 2];
          const far = (p: number[]) => Math.hypot(p[0] - tail[0], p[1] - tail[1]);
          const tip = points.reduce((a, b) => (far(b) > far(a) ? b : a));
          out.push({ kind: "path", tail, tip: [...tip], color: state.fillStyle, width: state.lineWidth });
        } else if (op === "strokeText") {
          outlined.set(args.join("\n"), state.strokeStyle);
        } else if (op === "fillText") {
          const outline = outlined.get(args.join("\n")) ?? "";
          out.push({ kind: "text", text: args[0], x: args[1], y: args[2], color: state.fillStyle, outline, size: sizeOf(state.font) });
        }
      }
      return out;
    },
    // いま canvas に見えているはずのものを、塗るか線を引くかした順に、そのときの設定ごと返す。
    paints(): Paint[] {
      const from = calls.map((c) => c.op).lastIndexOf("clearRect") + 1;
      const out: Paint[] = [];
      // 道すじは、消しても、beginPath までは残る。
      let path: Paint["path"] = [];
      calls.forEach(({ op, args, state }, i) => {
        if (op === "beginPath") path = [];
        else if (STEPS.includes(op)) path = [...path, { op, args }];
        else if (i >= from && PAINTS.includes(op)) out.push({ op: op as Paint["op"], args, path: op === "fill" || op === "stroke" ? path : [], style: state as Style });
      });
      return out;
    },
    // いま canvas に見えているはずの印を、描かれた順に返す。同じ点線の四角を色を替えて重ねたものは1つと数える。
    marks(): Mark[] {
      const from = calls.map((c) => c.op).lastIndexOf("clearRect") + 1;
      const out: Mark[] = [];
      let dashed = false;
      const dashes: boolean[] = [];
      let box: number[] | null = null;
      for (const { op, args } of calls.slice(from)) {
        if (op === "save") dashes.push(dashed);
        else if (op === "restore") dashed = dashes.pop() ?? false;
        else if (op === "setLineDash") dashed = (args[0] as number[]).length > 0;
        else if (op === "beginPath") box = null;
        else if (op === "arc") out.push({ kind: "knob", x: args[0], y: args[1], r: args[2] });
        else if (op === "rect") box = args;
        else if (op === "stroke" && box && dashed) {
          const [x, y, w, h] = box;
          const last = out.at(-1);
          if (!(last?.kind === "frame" && last.x === x && last.y === y && last.w === w && last.h === h)) out.push({ kind: "frame", x, y, w, h });
        }
      }
      return out;
    },
  };
}

export type Paper = ReturnType<typeof createPaper>;

// happy-dom の canvas は描けない（getContext が null を返す）。描く命令を覚えるだけの代わりを入れて、
// 画面が canvas に何を描かせたかを読めるようにする。vi.restoreAllMocks() で元に戻る。
export function fakeCanvas() {
  const papers = new Map<HTMLCanvasElement, Paper>();
  const paperOf = (canvas: HTMLCanvasElement) => {
    if (!papers.has(canvas)) papers.set(canvas, createPaper(canvas));
    return papers.get(canvas)!;
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    return kind === "2d" ? paperOf(this).ctx : null;
  } as any);
  return { of: paperOf, canvases: () => [...papers.keys()] };
}
