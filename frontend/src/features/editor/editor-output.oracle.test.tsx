/*
この oracle は、注釈の画面からクリップボードへ送る画像の約束を受け持つ。返事を待つあいだのことは editor-images.oracle.test.tsx が受け持つ。
受け持つコードは src/features/editor/create-editor.ts#createEditor。

```ts
縮めて出している 3000×2000 の画像に注釈を描いて ↵   // → 3000×2000 の PNG に、画像と、見えている注釈がそのまま入る
図形を選んだまま ↵                                // → 選んだ印は入らない
打っている途中でコピーのボタン                      // → 打った文字も入る
画像を作れない・送れない                          // → 理由が出て、注釈は残り、もう一度コピーできる
```

- 送る画像（copied image）

モデルは、置いた図形を画像のピクセルで持つ。画面で同じ太さに見えるよう、線の太さと文字の大きさは倍率で割る。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

// 画像の大きさと、画面での倍率。どれも、図形を 4 段に分けて置ける高さがある。
const SIZES = [
  { width: 800, height: 600, zoom: 1 },
  { width: 800, height: 600, zoom: 0.5 },
  { width: 3000, height: 2000, zoom: 0.2 },
  { width: 333, height: 777, zoom: 1 },
  { width: 2400, height: 1000, zoom: 0.4 },
];
type Kind = "rect" | "arrow" | "text";
const HOWS = ["enter", "command", "button", "menu"] as const;
// 1 回のコピーの結果。noPng は画像を作れない、throws は送れない、refused は理由つきの失敗、blank は理由のない失敗。
const RESULTS = ["ok", "noPng", "throws", "refused", "blank"] as const;
type Attempt = { how: (typeof HOWS)[number]; result: (typeof RESULTS)[number] };
// picked は、はじめの図形を選んでおくこと。typing は、文字を打っている途中で（コピーのボタンで）始めること。
type History = { size: number; shapes: Kind[]; picked: boolean; typing: boolean; attempts: Attempt[] };
const attemptArb: fc.Arbitrary<Attempt> = fc.record({ how: fc.constantFrom(...HOWS), result: fc.constantFrom(...RESULTS) });
const historyArb: fc.Arbitrary<History> = fc.record({
  size: fc.nat(SIZES.length - 1),
  shapes: fc.array(fc.constantFrom<Kind>("rect", "arrow", "text"), { maxLength: 3 }),
  picked: fc.boolean(),
  typing: fc.boolean(),
  attempts: fc.array(attemptArb, { minLength: 1, maxLength: 3 }),
});

// ── モデル ───────────────────────────────────────────────

const RED = "#ff3b30";
const STATES = ["copied", "copied shrunk", "picked", "typing", "nothing drawn", "no png", "could not send", "refused", "failed without a reason", "copied after a failure"] as const;
type Item = { kind: "rect"; x: number; y: number; w: number; h: number; color: string; width: number } | { kind: "arrow"; tail: number[]; tip: number[]; color: string } | { kind: "text"; text: string; x: number; y: number; size: number; color: string };
const near = (n: number) => Math.round(n * 1000) / 1000;
// k 番目の図形を置く段。左上から右下へ引く。
const band = (h: History, k: number) => {
  const { width, height } = SIZES[h.size];
  return { x: width * 0.1, y: height * (0.1 + 0.25 * k), right: width * 0.8, bottom: height * (0.2 + 0.25 * k) };
};
const itemAt = (h: History, kind: Kind, k: number, text: string): Item => {
  const { zoom } = SIZES[h.size];
  const { x, y, right, bottom } = band(h, k);
  if (kind === "rect") return { kind, x: near(x), y: near(y), w: near(right - x), h: near(bottom - y), color: RED, width: near(5 / zoom) };
  if (kind === "arrow") return { kind, tail: [Math.round(x), Math.round(y)], tip: [Math.round(right), Math.round(bottom)], color: RED };
  // 押した所が 1 行目の縦の中央（文字の並ぶ線は、テスト用の canvas では中央から文字の大きさの 0.4 倍下）。
  return { kind, text, x: near(x), y: near(y + (24 * 0.4) / zoom), size: near(24 / zoom), color: RED };
};
const REASON: Record<Attempt["result"], string> = { ok: "", noPng: "画像を作れませんでした。", throws: "つながりません", refused: "だめでした", blank: "コピーできませんでした。" };
const PENDING = "打ちかけ";
// 成功するまで続け、成功したら閉じるので、そのあとはない。
const attemptsOf = (h: History) => {
  const done = h.attempts.findIndex((a) => a.result === "ok");
  return done < 0 ? h.attempts : h.attempts.slice(0, done + 1);
};

function simulate(h: History) {
  const { width, height, zoom } = SIZES[h.size];
  const items = [...h.shapes.map((kind, k) => itemAt(h, kind, k, `文${k}`)), ...(h.typing ? [itemAt(h, "text", h.shapes.length, PENDING)] : [])];
  const states = new Set<string>();
  if (h.picked && h.shapes.length && !h.typing) states.add("picked");
  if (h.typing) states.add("typing");
  if (!items.length) states.add("nothing drawn");
  const attempts = attemptsOf(h).map(({ result }, i) => {
    if (result === "ok") {
      states.add("copied");
      if (zoom < 1) states.add("copied shrunk");
      if (i > 0) states.add("copied after a failure");
    } else states.add({ noPng: "no png", throws: "could not send", refused: "refused", blank: "failed without a reason" }[result]);
    return {
      made: { width, height, type: "image/png", image: true, at: [0, 0, width, height], items, marks: 0 },
      sent: result === "noPng" ? null : { url: "/plugin/screenshot/copy", method: "POST", made: true },
      reason: REASON[result],
      closed: result === "ok",
      left: result === "ok" ? [] : items,
    };
  });
  return { attempts, states: [...states] };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
let token = 800_000;

async function driver(h: History, observe: Observe) {
  vi.useFakeTimers();
  const { width, height, zoom } = SIZES[h.size];
  const shot = { ...SHOT, width, height, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  const { respond } = backend;
  const screen = await openEditor(backend, shot);
  // PNG を作った canvas と、できた PNG。
  const made: { canvas: HTMLCanvasElement; type?: string; blob: Blob }[] = [];
  let noPng = false;
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done, type) {
    const blob = new Blob([`png ${made.length}`], { type });
    made.push({ canvas: this, type, blob });
    done(noPng ? null : blob);
  });
  try {
    screen.display.zoom = zoom;
    const px = (x: number, y: number): [number, number] => [x * zoom, y * zoom];
    const tool = (id: string) => {
      screen.click(screen.$(`#tool-${id}`)!);
      flush();
    };
    const read = (list: ReturnType<typeof screen.drawn>): Item[] =>
      list.flatMap((d): Item[] => {
        if (d.kind === "rect") return [{ kind: "rect", x: near(d.x), y: near(d.y), w: near(d.w), h: near(d.h), color: d.color, width: near(d.width) }];
        if (d.kind === "path") return [{ kind: "arrow", tail: d.tail.map(Math.round), tip: d.tip.map(Math.round), color: d.color }];
        if (d.kind === "text") return [{ kind: "text", text: d.text, x: near(d.x), y: near(d.y), size: near(d.size), color: d.color }];
        return [];
      });
    const startText = (k: number, text: string) => {
      const { x, y } = band(h, k);
      tool("text");
      screen.press(...px(x, y));
      screen.release(...px(x, y));
      flush();
      screen.write(text);
      flush();
    };
    for (const [k, kind] of h.shapes.entries()) {
      const { x, y, right, bottom } = band(h, k);
      if (kind === "text") {
        startText(k, `文${k}`);
        screen.key("Enter", { code: "Enter" });
      } else {
        tool(kind);
        screen.drag(px(x, y), px(right, bottom));
      }
      flush();
    }
    if (h.picked && h.shapes.length) {
      const { x, y, right, bottom } = band(h, 0);
      const at = h.shapes[0] === "rect" ? px(x, (y + bottom) / 2) : h.shapes[0] === "arrow" ? px((x + right) / 2, (y + bottom) / 2) : px(x + 6 / zoom, y);
      screen.press(...at);
      screen.release(...at);
      flush();
    }
    if (h.typing) startText(h.shapes.length, PENDING);
    observe("picked", screen.hints().includes("選ぶのをやめる") && screen.marks().length > 0);

    for (const [i, { how, result }] of attemptsOf(h).entries()) {
      noPng = result === "noPng";
      backend.respond = () => {
        if (result === "throws") throw new Error("つながりません");
        return result === "ok" ? new Response(null, { status: 204 }) : new Response(result === "refused" ? "だめでした\n" : " \n", { status: 500 });
      };
      const [postsBefore, madeBefore] = [backend.posts.length, made.length];
      const typing = screen.hints().includes("入力をやめる");
      // 打っている途中の ↵ や ⌘C は、入力欄のもの。ボタンだけがコピーになる。
      if (typing || how === "button") screen.click(screen.$("#copy")!);
      else if (how === "enter") screen.key("Enter", { code: "Enter" });
      else if (how === "command") screen.key("c", { code: "KeyC", metaKey: true });
      else document.dispatchEvent(new Event("copy", { bubbles: true, cancelable: true }));
      flush();
      await vi.advanceTimersByTimeAsync(300);
      flush();
      const png = made[madeBefore];
      const out = screen.output();
      const [image, ...rest] = out?.drawn ?? [];
      const post = backend.posts[postsBefore];
      const reason = screen.hints();
      observe(`attempt ${i + 1}`, {
        made: {
          width: png?.canvas.width,
          height: png?.canvas.height,
          type: png?.type,
          image: image?.kind === "image" && image.source === screen.image(),
          at: image?.kind === "image" ? image.at : null,
          items: read(rest),
          marks: out?.marks.length,
        },
        sent: post ? { url: post.url, method: post.method, made: post.body === png?.blob } : null,
        reason: reason.includes("esc") ? "" : reason,
        closed: backend.argsOf("EditorClose").some(([t]) => t === token),
        left: read(screen.drawn()),
        once: [backend.posts.length - postsBefore <= 1, made.length - madeBefore],
      });
    }
  } finally {
    backend.respond = respond;
    toBlob.mockRestore();
    screen.dispose();
    vi.useRealTimers();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => object) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: { ...(o.value as object), ...change(o.value) } } : o));
const constructed = (name: string, enters: string[], start: Partial<History>) => ({ name, enters, build: (g: History): History => ({ ...g, ...start }) });
const by = (how: Attempt["how"], result: Attempt["result"]): Attempt => ({ how, result });
const LIST = [
  constructed("a shrunk image", ["copied", "copied shrunk"], { size: 2, shapes: ["rect", "arrow", "text"], attempts: [by("enter", "ok")] }),
  constructed("a picked shape", ["picked"], { shapes: ["rect", "arrow"], picked: true, typing: false, attempts: [by("command", "ok")] }),
  constructed("while typing", ["typing", "refused", "copied after a failure"], { shapes: ["arrow"], typing: true, attempts: [by("button", "refused"), by("menu", "ok")] }),
  constructed("nothing drawn", ["nothing drawn"], { shapes: [], typing: false, attempts: [by("menu", "ok")] }),
  constructed("failures, then a copy", ["no png", "could not send"], { shapes: ["text"], attempts: [by("enter", "noPng"), by("button", "throws"), by("command", "ok")] }),
  constructed("a failure without a reason", ["failed without a reason"], { attempts: [by("enter", "blank")] }),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];

oracleProperty({
  id: "copied image",
  resolve: (h: History) => h,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (h: History) => new Set(simulate(h).states),
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どの方法でコピーしても（↵・⌘C・ボタン・メニュー）、画面でどれだけ縮めて出していても、送るのは、元の画像と同じピクセル数の PNG を 1 つだけ。元の画像を全面に描き、その上に、画面に見えている注釈を、同じ場所・大きさ・色・重なりの順で描く。打っている途中の文字も入り、選んだ印やつまみは入らない。うまくいけば閉じる。画像を作れない・送れない・断られたときは、閉じずに理由を出し（理由の文がなければ「コピーできませんでした。」）、注釈は残って、もう一度コピーすれば同じ画像を送る。画像を作れなければ、何も送らない。",
    authority:
      "editor.test.tsx「縮めて出していても、送る画像は元のピクセルの大きさ」「注釈がなくてもコピーできる」「打っている途中でコピーのボタンを押すと、打った文字も入れて送る」「選んだ図形は、選んだ印なしでコピーされる」「理由の文がない失敗、送れなかった失敗、画像を作れなかった失敗も、文にして出す」; create-editor.ts の copy の説明「注釈を焼き込んだ画像をクリップボードに入れて、閉じる」",
    limits: "本物の canvas が描く画素と、PNG の中身は見ない（描く命令を見る）。文字の縁取りの色と、矢印の線の太さは見ない。色は赤、太さは中だけ。Go がクリップボードに入れる所は見ない。",
  },
  histories: { arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 30, fixedSeeds: [1], bases: 1, constructed: LIST, fixed: [] },
  check: (h, trace, expected) => {
    const law = "copied image";
    const picked = differs("picked", law, valueAt(trace, "picked"), h.picked && h.shapes.length > 0 && !h.typing, "選んだ印が、画面に出ているはずのときと違う");
    if (picked) return picked;
    for (const [i, want] of expected.attempts.entries()) {
      const verdict = differs(`attempt ${i + 1}`, law, valueAt(trace, `attempt ${i + 1}`), { ...want, once: [true, 1] }, "送った画像か、そのあとの画面が、見えていたとおりでない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "画面に出している大きさの画像を送る", law: "copied image", history: { constructed: "a shrunk image" }, corrupt: corrupt("attempt 1", (v) => ({ made: { ...v.made, width: 600, height: 400 } })) },
    { name: "選んだ印が、送る画像に入る", law: "copied image", history: { constructed: "a picked shape" }, corrupt: corrupt("attempt 1", (v) => ({ made: { ...v.made, marks: 4 } })) },
    { name: "打っている途中の文字が入らない", law: "copied image", history: { constructed: "while typing" }, corrupt: corrupt("attempt 1", (v) => ({ made: { ...v.made, items: v.made.items.slice(0, 1) } })) },
    { name: "画像を作れないのに、空のものを送る", law: "copied image", history: { constructed: "failures, then a copy" }, corrupt: corrupt("attempt 1", () => ({ sent: { url: "/plugin/screenshot/copy", method: "POST", made: false } })) },
    { name: "失敗すると、注釈が消える", law: "copied image", history: { constructed: "failures, then a copy" }, corrupt: corrupt("attempt 2", () => ({ left: [] })) },
  ],
});
