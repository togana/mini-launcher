/*
この oracle は、注釈の画面が何枚もの画像を続けて扱うときの約束を受け持つ。1枚の画像の中での操作は editor.oracle.test.tsx が受け持つ。
受け持つコードは src/features/editor/create-editor.ts#createEditor。

```ts
↵ → 返事が来る前に次の画像 → 前のコピーの失敗が届く   // → いまの画像には何も起きない。前のコピーはやめない
↵ → 返事が来る前に Go からの「閉じる」                // → コピーをやめて閉じる
esc → 返事が来る前にもう一度 esc                    // → コピーは続き、返事が来たら閉じる
↵ → 返事が来る前に ⌘Z・⌫・色や大きさ                // → 注釈は変わらない。次に描く色と太さ、道具は選べる
esc → 失敗 → 理由が出ているあいだに esc              // → コピーせずに閉じる
↵ → 失敗 → 2秒 → ↵ → また失敗 → 2秒                // → 2つ目の理由がまだ出ている（出してから 4 秒）
閉じる                                             // → 画面を空にして、それを描いてから、Go に閉じてもらう
```

コピーの返事はあとから届く。そのあいだに、次の画像が届く・閉じる・もう一度コピーすることがある。並びは、この出来事を混ぜたもの。
モデルが持つのは、いまの画像・いまの画像のコピーが返事を待っているか・出ている理由とその時刻・注釈の色と大きさ・選んでいるか・
取り消しの履歴・帯で選んでいるもの・打っている途中か、だけ。

- 返事を待つコピー（copy in flight）: いまの画像のコピーの返事だけが、画面を閉じるか、理由を出す。前の画像のコピーは続くが、
  その結果は何も変えない。返事を待つあいだ、注釈は変えられない（変えても、送った画像には入らず、閉じると失われる）。Go からの「閉じる」で閉じたら、いまの画像のコピーはやめる。理由は、出してから 4 秒だけ出て、閉じるか
  次の画像で消える。esc は ↵ と同じくコピーするので、返事を待つあいだの esc は何もしない（やめると、esc を2度押しただけで
  クリップボードに入らない）。ただ、理由が出ているあいだの esc は、コピーせずに閉じる（このウィンドウには閉じるボタンが
  ないので、コピーが失敗し続けても出られるようにする）。
- 空にしてから閉じる（blank before closing）: Go に閉じてもらうとき、画面にはもう画像も注釈も打ちかけも理由もなく、
  その空の画面が少なくとも1回は描かれている。

時計は偽物で進める。出来事のあいだは 200ms、「待つ」は 2150ms。注釈はマスに分けて描くので、重ならない。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, violation, type Observation, type Verdict } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor, type EditorScreen } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

// draw: 囲いを描く。type: 文字を打ち始める。enter: ↵。button: 帯のコピー。ok / fail: 返事を待つコピーのうち、いちばん古いものの返事。
// lastFail: いちばん新しいコピーの失敗。next: 次の画像。esc: esc。close: Go からの「閉じる」。wait: 2 秒ほど待つ。
// select: いちばん手前の注釈をクリックして選ぶ。undo・redo・delete（⌫）・grow（⌘+）はキー、color は次の色のキー、size は帯の次の太さ、
// tool は矢印の道具のキー。
const OPS = ["draw", "type", "enter", "button", "ok", "fail", "lastFail", "next", "esc", "close", "wait", "select", "undo", "redo", "delete", "color", "size", "grow", "tool"] as const;
type Op = (typeof OPS)[number];
type History = { ops: Op[] };
const MAX_OPS = 12;
const GAP_MS = 200;
const WAIT_MS = 2150;
const FLASH_MS = 4000;

// ── モデル ───────────────────────────────────────────────

const STATES = [
  "copy closes",
  "copy fails",
  "copy fails twice in 4 seconds",
  "reason expires",
  "old copy answers",
  "next image while copying",
  "next image over a reason",
  "closed while copying",
  "closed over a reason",
  "closed while typing",
  "copy while copying",
  "copy while typing",
  "copied by esc",
  "esc while copying",
  "esc while copying over a reason",
  "esc over a reason",
  "esc while closed",
  "undo while copying",
  "redo while copying",
  "delete while copying",
  "restyled while copying",
  "grown while copying",
  "chosen while copying",
  "esc while copying with a selection",
] as const;
type State = (typeof STATES)[number];
// image は、最初の画像からいくつ目か（出ていなければ null）。shapes は注釈ごとの種類・色・大きさ（画面の px）で、posts は送った画像ごとのその一覧。
// selected は、図形を選んでいるか（理由が出ているあいだは案内が読めないので、いつも false）。
type Seen = {
  image: number | null; reason: string; typing: boolean; shapes: string[]; selected: boolean; undo: boolean; redo: boolean;
  bar: { tool: string; color: string; size: string }; closed: number[]; posts: string[][]; aborted: number[];
};
// 帯の色と、太さごとの囲いの線・文字の大きさ（docs/usage.md と editor.test.tsx のとおり）。
const COLORS = [["赤", "#ff3b30"], ["黄", "#ffcc00"], ["緑", "#34c759"], ["青", "#0a84ff"], ["黒", "#1b1c1f"], ["白", "#ffffff"]];
const SIZES = [["小", 3, 16], ["中", 5, 24], ["大", 8, 36]] as const;
// ⌘+ で 1 段ずつ大きくなる、文字の大きさ。
const FONT_STEPS = [16, 18, 20, 24, 28, 32, 36, 42, 48, 56, 64, 72, 96];
type Shape = { kind: "rect" | "text"; color: number; px: number };
const lookOf = (s: Shape) => `${s.kind} ${COLORS[s.color][1]} ${s.px}`;
type Planned = { seen: Seen; states: State[] };
const reasonOf = (post: number) => `理由 ${post}`;

function simulate({ ops }: History): Planned[] {
  let now = 0;
  let latest = 0;
  let image: number | null = 0;
  let typing = false;
  let shapes: Shape[] = [];
  let past: Shape[][] = [];
  let future: Shape[][] = [];
  let selected: number | null = null;
  let [tool, color, size] = ["矢印", 0, 1];
  // いまの画像のコピーが、返事を待っているなら、その番号。
  let copying: number | null = null;
  let reason: { text: string; until: number } | null = null;
  const closed: number[] = [];
  const posts: string[][] = [];
  const aborted: number[] = [];
  const waiting: number[] = [];
  return ops.map((op) => {
    const states: State[] = [];
    if (reason && reason.until <= now) reason = null;
    const shut = () => {
      if (image === null) return;
      if (reason) states.push("closed over a reason");
      if (typing) states.push("closed while typing");
      if (copying !== null) {
        states.push("closed while copying");
        aborted.push(copying);
        waiting.splice(waiting.indexOf(copying), 1);
      }
      closed.push(image);
      clear();
      [image, typing, copying, reason] = [null, false, null, null];
    };
    const clear = () => {
      [shapes, past, future, selected] = [[], [], [], null];
    };
    // 注釈を変える。見た目が変わらなければ、履歴は増えない。
    const change = (next: Shape[]) => {
      if (JSON.stringify(next) === JSON.stringify(shapes)) return;
      [shapes, past, future] = [next, [...past, shapes], []];
    };
    const restyle = (f: (s: Shape) => Shape) => {
      if (selected !== null) change(shapes.map((s, i) => (i === selected ? f(s) : s)));
    };
    const commit = () => {
      if (typing) change([...shapes, { kind: "text", color, px: SIZES[size][2] }]);
      typing = false;
    };
    const copy = () => {
      if (image === null) return;
      if (copying !== null) return void states.push("copy while copying");
      if (typing) states.push("copy while typing");
      commit();
      copying = posts.length;
      waiting.push(copying);
      posts.push(shapes.map(lookOf));
    };
    const answer = (post: number | undefined, ok: boolean) => {
      if (post === undefined) return;
      waiting.splice(waiting.indexOf(post), 1);
      if (post !== copying) return void states.push("old copy answers");
      if (ok) {
        // 返事が来たので、やめるものはない。
        copying = null;
        states.push("copy closes");
        shut();
        return;
      }
      copying = null;
      states.push(reason ? "copy fails twice in 4 seconds" : "copy fails");
      reason = { text: reasonOf(post), until: now + FLASH_MS };
    };
    if (op === "draw" || op === "type") {
      // 打っている途中なら、↵ で確定するだけ（ドライバーも同じ）。送っている最中は描けない。
      if (typing) commit();
      else if (image !== null) {
        tool = op === "draw" ? "囲い" : "テキスト";
        if (copying === null) {
          selected = null;
          if (op === "draw") change([...shapes, { kind: "rect", color, px: SIZES[size][1] }]);
          else typing = true;
        }
      }
    } else if (["select", "undo", "redo", "delete", "color", "size", "grow", "tool"].includes(op)) {
      // 打っている途中なら、↵ で確定するだけ（ドライバーも同じ）。
      const frozen = copying !== null;
      if (typing) commit();
      else if (op === "size") {
        // 帯のボタンは、画像が出ていなくても押せる。
        size = (size + 1) % 3;
        if (frozen && selected !== null) states.push("restyled while copying");
        if (!frozen) restyle((s) => ({ ...s, px: SIZES[size][s.kind === "rect" ? 1 : 2] }));
      } else if (image !== null) {
        if (op === "tool") tool = "矢印";
        else if (op === "color") {
          color = (color + 1) % 6;
          if (frozen) states.push(selected !== null ? "restyled while copying" : "chosen while copying");
          else restyle((s) => ({ ...s, color }));
        } else if (frozen) {
          if (op === "undo" && past.length) states.push("undo while copying");
          if (op === "redo" && future.length) states.push("redo while copying");
          if (op === "delete" && selected !== null) states.push("delete while copying");
          if (op === "grow" && selected !== null && shapes[selected].kind === "text") states.push("grown while copying");
        } else if (op === "select") selected = shapes.length ? shapes.length - 1 : null;
        else if (op === "grow") restyle((s) => (s.kind === "text" ? { ...s, px: FONT_STEPS[FONT_STEPS.indexOf(s.px) + 1] ?? s.px } : s));
        else if (op === "delete" && selected !== null) {
          change(shapes.filter((_, i) => i !== selected));
          selected = null;
        } else if (op === "redo") {
          if (future.length) [shapes, past, future, selected] = [future.at(-1)!, [...past, shapes], future.slice(0, -1), null];
        } else if (past.length) [shapes, past, future, selected] = [past.at(-1)!, past.slice(0, -1), [...future, shapes], null];
      }
    } else if (op === "enter") typing ? commit() : copy();
    else if (op === "button") copy();
    else if (op === "ok" || op === "fail") answer(waiting[0], op === "ok");
    else if (op === "lastFail") answer(waiting.at(-1), false);
    else if (op === "next") {
      if (copying !== null) states.push("next image while copying");
      if (reason) states.push("next image over a reason");
      clear();
      [image, typing, copying, reason] = [++latest, false, null, null];
    } else if (op === "esc") {
      if (image === null) states.push("esc while closed");
      else if (typing) typing = false;
      else if (copying !== null) states.push(selected !== null ? "esc while copying with a selection" : reason ? "esc while copying over a reason" : "esc while copying");
      else if (selected !== null) selected = null;
      else if (reason) {
        states.push("esc over a reason");
        shut();
      } else {
        states.push("copied by esc");
        copy();
      }
    } else if (op === "close") shut();
    now += op === "wait" ? WAIT_MS : GAP_MS;
    if (reason && reason.until <= now) {
      states.push("reason expires");
      reason = null;
    }
    const bar = { tool, color: COLORS[color][0], size: SIZES[size][0] };
    return { states, seen: { image, reason: reason?.text ?? "", typing, shapes: shapes.map(lookOf), selected: selected !== null && !reason, undo: past.length > 0, redo: future.length > 0, bar, closed: [...closed], posts: [...posts], aborted: [...aborted] } };
  });
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
// 画面が空かどうか。Go に閉じてもらうときに読む。painted は、空の画面で始まったフレームの数。
type Blank = { image: boolean; shapes: number; marks: number; typing: boolean; reason: string; grab: boolean; painted: number };
let token = 100_000;
const shotAt = (first: number, k: number) => ({ ...SHOT, id: `shot-${first + k}`, url: `/plugin/screenshot/image/shot-${first + k}`, token: first + k });

async function driver(history: History, observe: Observe) {
  vi.useFakeTimers();
  const first = (token += 100);
  let screen: EditorScreen | null = null;
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const { respond, handlers } = backend;
  const close = handlers.EditorClose;
  const postsFrom = backend.posts.length;
  // 帯に理由が出ているあいだは、キーの案内（いつも esc を含む）の代わりに、理由だけが出る。どんな文でも読む。
  const reasonIn = (s: EditorScreen) => (s.hints().includes("esc") ? "" : s.hints());
  const typing = (s: EditorScreen) => s.hints().includes("入力をやめる") || s.input().style.left !== "";
  let watching = true;
  try {
    screen = await openEditor(backend, shotAt(first, 0));
    const s = screen;
    let painted = 0;
    const watch = () => {
      painted = s.image().hasAttribute("src") ? 0 : painted + 1;
      if (watching) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
    let step = 0;
    handlers.EditorClose = () => {
      const blank: Blank = {
        image: s.image().hasAttribute("src"),
        shapes: s.drawn().length,
        marks: s.marks().length,
        typing: typing(s),
        reason: reasonIn(s),
        grab: s.hints().includes("ドラッグ"),
        painted,
      };
      observe(`closing ${step}`, blank);
    };
    // 返事を待っているコピー。やめたものは、返事をしない。
    const answers = new Map<number, (r: Response) => void>();
    backend.respond = () => {
      const post = backend.posts.length - 1 - postsFrom;
      return new Promise((resolve) => answers.set(post, resolve));
    };
    const aborted = () => backend.aborted.map((p) => backend.posts.indexOf(p) - postsFrom).filter((k) => k >= 0);
    const waiting = () => [...answers.keys()].filter((k) => !aborted().includes(k)).sort((a, b) => a - b);
    const answer = (post: number | undefined, ok: boolean) => {
      if (post === undefined) return;
      answers.get(post)!(ok ? new Response(null, { status: 204 }) : new Response(reasonOf(post) + "\n", { status: 500 }));
      answers.delete(post);
    };
    // 囲いは線の太さ、文字は文字の大きさ。
    const looksOf = (drawn: ReturnType<EditorScreen["drawn"]>) =>
      drawn.flatMap((d) => (d.kind === "image" ? [] : [`${d.kind} ${d.color} ${d.kind === "text" ? d.size : d.width}`]));
    const posted: string[][] = [];
    let latest = 0;
    let cell = 0;
    const enter = () => s.key("Enter", { code: "Enter" });
    // 描く場所はマスに分ける（6 列 × 4 行、1 マス 130 × 140px）。
    const place = (): [number, number] => {
      const at: [number, number] = [20 + (cell % 6) * 130, 20 + Math.floor(cell / 6) * 140];
      cell++;
      return at;
    };
    for (const [i, op] of history.ops.entries()) {
      step = i + 1;
      if (["draw", "type", "select", "undo", "redo", "delete", "color", "size", "grow", "tool"].includes(op) && typing(s)) enter();
      else if (op === "draw") {
        s.key("r", { code: "KeyR" });
        flush();
        const [x, y] = place();
        s.drag([x, y], [x + 80, y + 80]);
        // 描いた囲いの角の上に、マウスを置いておく。
        s.moveTo(x + 80, y + 80);
      } else if (op === "type") {
        s.key("t", { code: "KeyT" });
        flush();
        const [x, y] = place();
        s.press(x, y + 40);
        s.release(x, y + 40);
        flush();
        if (typing(s)) s.write("ab");
      } else if (op === "select") {
        const top = s.drawn().at(-1);
        if (top?.kind === "rect" || top?.kind === "text") {
          const at: [number, number] = top.kind === "rect" ? [top.x, top.y + top.h / 2] : [top.x + 2, top.y - 5];
          s.moveTo(...at);
          s.press(...at);
          s.release(...at);
        }
      } else if (op === "undo" || op === "redo") s.key("z", { code: "KeyZ", metaKey: true, shiftKey: op === "redo" });
      else if (op === "delete") s.key("Backspace", { code: "Backspace" });
      else if (op === "grow") s.key("=", { code: "Equal", metaKey: true });
      else if (op === "tool") s.key("a", { code: "KeyA" });
      else if (op === "color") {
        const next = String(((COLORS.findIndex(([name]) => name === s.picked().color) + 1) % 6) + 1);
        s.key(next, { code: "Digit" + next });
      } else if (op === "size") s.click(s.$(`#size-${((SIZES.findIndex(([name]) => name === s.picked().size) + 1) % 3) + 1}`)!);
      else if (op === "enter") enter();
      else if (op === "button") s.click(s.$("#copy")!);
      else if (op === "ok" || op === "fail") answer(waiting()[0], op === "ok");
      else if (op === "lastFail") answer(waiting().at(-1), false);
      else if (op === "next") s.shot(shotAt(first, ++latest));
      else if (op === "esc") s.key("Escape", { code: "Escape" });
      else if (op === "close") backend.emit("editor-close", undefined);
      flush();
      await vi.advanceTimersByTimeAsync(op === "wait" ? WAIT_MS : GAP_MS);
      flush();
      while (posted.length < backend.posts.length - postsFrom) posted.push(looksOf(s.output()!.drawn));
      const src = s.image().getAttribute("src");
      const seen: Seen = {
        image: src === null ? null : Number(/shot-(\d+)$/.exec(src)?.[1]) - first,
        reason: reasonIn(s),
        typing: typing(s),
        shapes: looksOf(s.drawn()),
        selected: s.hints().includes("選ぶのをやめる"),
        undo: s.canUndo(),
        redo: s.canRedo(),
        bar: s.picked(),
        closed: backend.argsOf("EditorClose").map(([t]) => (t as number) - first).filter((k) => k >= 0),
        posts: [...posted],
        aborted: aborted(),
      };
      observe(`step ${step}`, seen);
    }
  } finally {
    watching = false;
    backend.respond = respond;
    handlers.EditorClose = close;
    screen?.dispose();
    spy.mockRestore();
    vi.useRealTimers();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: object) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: { ...(o.value as object), ...change } } : o));

const prefixed = (name: string, enters: State[], prefix: Op[]) => ({
  name,
  enters,
  build: (g: History): History => ({ ops: [...prefix, ...g.ops].slice(0, MAX_OPS) }),
});
// owns は、法則ごとに直接書く（gap チェックは、ここにまとめて書いた owns を読めない）。
const COMMON = {
  resolve: (history: History) => history,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (history: History) => new Set<string>(simulate(history).flatMap((p) => p.states)),
};
const historyArb: fc.Arbitrary<History> = fc.record({ ops: fc.array(fc.constantFrom(...OPS), { minLength: 1, maxLength: MAX_OPS }) });
const histories = (constructed: ReturnType<typeof prefixed>[]) => {
  const states = [...new Set(constructed.flatMap((c) => c.enters))];
  return { arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 20, fixedSeeds: [1], bases: 1, constructed, fixed: [] };
};

oracleProperty({
  ...COMMON,
  id: "copy in flight",
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "コピーの返事を待つあいだに、次の画像が届いても、閉じても、もう一度コピーしようとしても、画面を閉じるか理由を出すのは、いまの画像のコピーの返事だけ。前の画像のコピーはやめずに続け、その返事は、成功でも失敗でも、いまの画像を変えない。いまの画像のコピーが返事を待つあいだは、重ねて送らず、描けない。取り消す・やり直す・消す・色や大きさを変えるキーやボタンでも、注釈は変わらない。道具と、次に描く色と太さは選べる。返事の前に Go から「閉じる」が届いたら、そのコピーをやめて閉じる。esc は、↵ と同じくコピーし、返事を待つあいだは何もしない。失敗の理由が出ているあいだの esc は、コピーせずに閉じる。失敗の理由は、いちばん新しいものを、出してから 4 秒だけ出し、閉じるか次の画像が届いたら消す。",
    authority:
      "editor.test.tsx「次の画像が届いても、前の画像の送信はやめない。その結果は、失敗でも、いまの画像には出さない」「前の画像の送信が終わっても、いまの画像を送っている最中は、重ねて送らない」「送っている最中は、もう一度コピーしようとしても送らず、描くこともできない」「送っている最中に閉じたら、送るのをやめる。そのあとの画像は、ふつうにコピーできる」「送っている最中の esc では、送るのをやめず、送り終えてから閉じる」「コピーできなかった理由が出ているあいだの esc は、コピーせずに閉じる」「閉じたあとに送信の失敗が返ってきても、理由を出さない。次の画像にも出ない」「理由が出ているあいだにもう一度失敗したら、そこから 4 秒出す」「コピーの失敗の理由が出ていても、次の画像が届いたら消す」「コピーの失敗の理由が出ていても、閉じると消える」; Decision by togana (GitHub togana), 2026-12-25: 返事を待つあいだは、注釈を変える操作は効かない。道具と、次に描く色と太さは選べる",
    limits:
      "出来事のあいだは 200ms あける（送る画像を作っている途中や、閉じている途中の出来事は見ない）。理由が 4 秒で消えるのは、前後 50ms 以上離れた時刻で見る。描いた注釈は、種類・色・大きさだけを見る（場所は見ない）。描くのは囲いとテキストだけ。返事を待つあいだの案内は、法則 resting が受け持つ。そのあいだ、押せない取り消しのボタンがどう見えるかは見ない。",
  },
  histories: histories([
    prefixed("an old failure after the next image", ["next image while copying", "old copy answers"], ["draw", "enter", "next", "draw", "fail"]),
    prefixed("an old success after the next image", ["next image while copying", "old copy answers"], ["enter", "next", "enter", "ok", "enter", "ok"]),
    prefixed("closed while copying", ["closed while copying", "esc while closed"], ["draw", "enter", "close", "esc", "next", "enter", "ok"]),
    prefixed("copied by esc", ["copied by esc"], ["draw", "esc", "ok"]),
    prefixed("esc twice", ["esc while copying"], ["draw", "esc", "esc", "ok"]),
    prefixed("esc after a failure", ["esc over a reason"], ["esc", "fail", "esc"]),
    prefixed("esc while copying again after a failure", ["esc while copying over a reason"], ["enter", "fail", "enter", "esc", "ok"]),
    prefixed("two failures", ["copy fails", "copy fails twice in 4 seconds", "reason expires"], ["enter", "fail", "wait", "enter", "fail", "wait", "wait"]),
    prefixed("a failure, then the next image fails too", ["next image over a reason"], ["enter", "fail", "wait", "next", "enter", "fail", "wait"]),
    prefixed("a failure, closed, then the next image fails too", ["closed over a reason"], ["enter", "fail", "wait", "esc", "next", "enter", "fail", "wait"]),
    prefixed("copy while copying", ["copy while copying", "copy closes"], ["draw", "enter", "draw", "enter", "button", "ok"]),
    prefixed("undone and deleted while copying", ["undo while copying", "delete while copying"], ["draw", "draw", "select", "enter", "undo", "delete", "fail"]),
    prefixed("redone while copying", ["redo while copying"], ["draw", "draw", "undo", "enter", "redo", "fail", "redo"]),
    prefixed("restyled while copying", ["restyled while copying", "chosen while copying"], ["draw", "select", "enter", "color", "size", "fail", "esc", "enter", "color"]),
    prefixed("grown while copying", ["grown while copying"], ["type", "enter", "select", "enter", "grow", "tool", "ok"]),
    prefixed("esc with a selection while copying", ["esc while copying with a selection"], ["draw", "select", "enter", "esc", "fail"]),
    prefixed("the copy button while typing", ["copy while typing"], ["draw", "type", "button", "fail"]),
  ]),
  check: (_, trace, expected) => {
    for (const [i, { seen }] of expected.entries()) {
      const verdict = differs(`step ${i + 1}`, "copy in flight", valueAt(trace, `step ${i + 1}`), seen, "画像・理由・送ったもの・やめたものが、いまの画像のコピーだけで決まっていない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "前の画像のコピーの失敗の理由が、いまの画像に出る", law: "copy in flight", history: { constructed: "an old failure after the next image" }, corrupt: corrupt("step 5", { reason: reasonOf(0) }) },
    { name: "次の画像が届いたら、前の画像のコピーをやめる", law: "copy in flight", history: { constructed: "an old failure after the next image" }, corrupt: corrupt("step 3", { aborted: [0] }) },
    { name: "閉じても、返事を待つコピーをやめない", law: "copy in flight", history: { constructed: "closed while copying" }, corrupt: corrupt("step 3", { aborted: [] }) },
    { name: "2つ目の理由が、1つ目の理由の 4 秒で消える", law: "copy in flight", history: { constructed: "two failures" }, corrupt: corrupt("step 6", { reason: "" }) },
    { name: "理由が、4 秒たっても消えない", law: "copy in flight", history: { constructed: "two failures" }, corrupt: corrupt("step 7", { reason: reasonOf(1) }) },
    { name: "返事を待つあいだの ⌘Z で、注釈が減る", law: "copy in flight", history: { constructed: "undone and deleted while copying" }, corrupt: corrupt("step 5", { shapes: ["rect #ff3b30 5"], redo: true }) },
    { name: "返事を待つあいだの 1〜6 で、送った図形の色が変わる", law: "copy in flight", history: { constructed: "restyled while copying" }, corrupt: corrupt("step 4", { shapes: ["rect #ffcc00 5"] }) },
    { name: "返事を待つあいだは、次に描く色も選べない", law: "copy in flight", history: { constructed: "restyled while copying" }, corrupt: corrupt("step 4", { bar: { tool: "囲い", color: "赤", size: "中" } }) },
    { name: "返事を待つあいだの ↵ で、重ねて送る", law: "copy in flight", history: { constructed: "copy while copying" }, corrupt: corrupt("step 4", { posts: [["rect #ff3b30 5"], ["rect #ff3b30 5"]] }) },
    { name: "esc で、コピーせずに閉じる", law: "copy in flight", history: { constructed: "copied by esc" }, corrupt: corrupt("step 2", { image: null, shapes: [], closed: [0], posts: [] }) },
    { name: "返事を待つあいだの esc で、コピーをやめて閉じる", law: "copy in flight", history: { constructed: "esc twice" }, corrupt: corrupt("step 3", { image: null, shapes: [], closed: [0], aborted: [0] }) },
    { name: "理由が出ているのに、esc でまたコピーする", law: "copy in flight", history: { constructed: "esc after a failure" }, corrupt: corrupt("step 3", { image: 0, closed: [], posts: [[], []] }) },
  ],
});

const EMPTY = { image: false, shapes: 0, marks: 0, typing: false, reason: "", grab: false };
oracleProperty({
  ...COMMON,
  id: "blank before closing",
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな出来事の並びのあとに、どう閉じても（コピーの成功・esc・Go からの「閉じる」）、Go に閉じてもらうとき、画面にはもう画像も、注釈も、つまみも、打ちかけも、コピーの失敗の理由も、マウスの下の図形の案内もない。しかも、空になった画面が、少なくとも1フレームは描かれている（次に開いた瞬間に、前の画像が見えない）。",
    authority:
      "create-editor.ts の close の説明「WebView は隠れている間は描き直さないので、空にしてから隠してもらう（そうしないと、次に開いた瞬間に前の画像が一瞬見える）」; editor.test.tsx「コピーの失敗の理由が出ていても、閉じると消える」「文字を打っている途中に Go から「閉じる」が届いたら、打ちかけを捨てて閉じる」「図形の上にマウスを置いたまま次の画像が届いたり、閉じたりしたら、案内とカーソルを戻す」",
    limits: "ウィンドウが隠れていて、フレームが進まないときは見ない。画像を受け取れていないまま閉じるときも見ない。",
  },
  histories: histories([
    prefixed("closed over a shape", [], ["draw", "close"]),
    prefixed("closed while typing", ["closed while typing"], ["type", "close"]),
    prefixed("closed over a reason", ["closed over a reason"], ["enter", "fail", "esc"]),
    prefixed("closed by a copy", ["copy closes"], ["draw", "enter", "ok"]),
    prefixed("closed while copying", ["closed while copying"], ["draw", "enter", "close"]),
  ]),
  check: (_, trace, expected): Verdict => {
    let before = 0;
    for (const [i, { seen }] of expected.entries()) {
      const at = `closing ${i + 1}`;
      const closes = seen.closed.length > before;
      before = seen.closed.length;
      const blank = valueAt(trace, at) as Blank | undefined;
      if (!closes) continue;
      if (!blank) return violation(at, "閉じるはずなのに、Go に閉じてもらっていない", "blank before closing");
      const { painted, ...rest } = blank;
      const verdict = differs(at, "blank before closing", rest, EMPTY, "Go に閉じてもらうとき、画面に前のものが残っている");
      if (verdict) return verdict;
      // 空の画面で始まったフレームが2つあれば、そのあいだに1回描かれている。
      if (painted < 2) return violation(at, `空にした画面が描かれる前に、Go に閉じてもらった（空で始まったフレームは ${painted}）`, "blank before closing");
    }
    return pass;
  },
  calibrations: [
    { name: "画像を残したまま閉じる", law: "blank before closing", history: { constructed: "closed over a shape" }, corrupt: corrupt("closing 2", { image: true }) },
    { name: "空にした画面を描かずに閉じる", law: "blank before closing", history: { constructed: "closed by a copy" }, corrupt: corrupt("closing 3", { painted: 0 }) },
    { name: "打ちかけを残したまま閉じる", law: "blank before closing", history: { constructed: "closed while typing" }, corrupt: corrupt("closing 2", { typing: true }) },
    { name: "理由を残したまま閉じる", law: "blank before closing", history: { constructed: "closed over a reason" }, corrupt: corrupt("closing 3", { reason: reasonOf(0) }) },
  ],
});
