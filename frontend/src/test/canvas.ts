import { vi } from "vitest";

// canvas に描かれたもの。座標と太さは canvas のピクセル。
export type Drawn =
  | { kind: "image"; source: unknown; at: number[] }
  | { kind: "rect"; x: number; y: number; w: number; h: number; color: string; width: number }
  // 塗りつぶした多角形（矢印）。tail は描き始めと描き終わりの頂点の中点、tip はそこからいちばん遠い頂点。
  | { kind: "path"; tail: number[]; tip: number[]; color: string; width: number }
  // outline は、同じ文字を同じ所に先に縁取りしていたときの、その色。縁取りがなければ ""。
  | { kind: "text"; text: string; x: number; y: number; color: string; outline: string; size: number };

type Call = { op: string; args: any[]; state: Record<string, any> };

const sizeOf = (font: string) => Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 10);

function createPaper(canvas: HTMLCanvasElement) {
  const calls: Call[] = [];
  let state: Record<string, any> = { fillStyle: "#000000", strokeStyle: "#000000", lineWidth: 1, font: "10px sans-serif" };
  const saved: Record<string, any>[] = [];
  const methods: Record<string, (...args: any[]) => unknown> = {
    save: () => saved.push({ ...state }),
    restore: () => (state = saved.pop() ?? state),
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
          out.push({ kind: "rect", x: args[0], y: args[1], w: args[2], h: args[3], color: state.strokeStyle, width: state.lineWidth });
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
