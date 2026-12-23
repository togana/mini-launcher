/*
この oracle は、注釈の画面が画像を受け取るところから、見せてよいと Go に知らせ、閉じてもらうところまでの約束を受け持つ。
開いている画像の中での操作は editor.oracle.test.tsx、コピーの返事との関係は editor-images.oracle.test.tsx が受け持つ。
受け持つコードは src/features/editor/create-editor.ts#createEditor。

```ts
画面が動き始める → Go に「いま出す画像」を聞く
  → 返事より先に次の画像が届く → 遅れて返事（前の画像）   // → 次の画像のまま。描いた注釈も残る
画像が届く → 読み込みが終わる → 描かれる                  // → EditorReady を 1 回だけ呼ぶ
画像を受け取れていない → esc → Go の返事                  // → Go が出している画像を閉じてもらう
```

画面が画像を受け取る道は2つある（起動時に聞いた返事と、Go からの "shot"）。Go は両方で同じ画像を渡すことがあり、
返事はいくらでも遅れる。番号（token）は、Go が出すたびに進む。

- いちばん新しい画像が残る（newest image stays）
- 描いてから知らせる（ready once painted）
- 閉じるのは、いま出ているものだけ（closes what is showing）

時計は偽物で進める。出来事のあいだは 240ms か、描き終える前の 5ms（続けては使わない）。「待つ」は 1680ms。
読み込みの上限（1500ms）と描く待ち（見えていれば2フレーム、隠れていれば 120ms）は、どの出来事とも重ならない。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, violation, type Observation, type Verdict } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor, type EditorScreen } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

// answer / lose: 返事を待つ EditorShot のうち、いちばん古いものの返事（lose は失敗）。返事の中身は、聞いたときに Go が出していた画像。
// event: 最初の画像が "shot" でも届く。take: Go が次の画像を出す。loaded / broken: いちばん新しい画像の読み込みが終わる（broken は失敗）。
// oldLoaded: いちばん古い読み込みが終わる。draw: 囲いを描く。esc: esc。close: Go からの「閉じる」。wait: 待つ。
const OPS = ["answer", "lose", "event", "take", "loaded", "broken", "oldLoaded", "draw", "esc", "close", "wait"] as const;
type Op = (typeof OPS)[number];
// soon は、次の出来事が、描き終える前（5ms 後）に来ること。
type Step = { op: Op; soon: boolean };
// hidden は、ウィンドウが隠れていてフレームが進まないこと。none は、はじめに Go が何も出していないこと。
type History = { hidden: boolean; none: boolean; steps: Step[] };
const MAX_OPS = 12;
const GAP_MS = 240;
const SOON_MS = 5;
const WAIT_MS = 1680;
const LOAD_MS = 1500;

// 最後に必ず待って、始まったことを終わらせる。5ms の間は続けない。
const timed = (h: History) => {
  let soon = false;
  return [...h.steps, { op: "wait", soon: false } as Step].map(({ op, soon: wants }) => {
    soon = wants && !soon && op !== "wait";
    return { op, soon, ms: soon ? SOON_MS : op === "wait" ? WAIT_MS : GAP_MS };
  });
};

// ── モデル ───────────────────────────────────────────────

const STATES = [
  "late answer after a newer image",
  "same image twice",
  "arrives after closing",
  "loaded",
  "load fails",
  "load never ends",
  "replaced while loading",
  "replaced before painting",
  "closed while loading",
  "closed before painting",
  "old load ends",
  "closed unseen",
  "arrives while asking",
  "asked twice",
  "nothing to close",
  "asking fails",
] as const;
type State = (typeof STATES)[number];
type Seen = { image: number | null; shapes: number; ready: number[]; closed: number[] };
type Planned = { seen: Seen; states: State[] };

function simulate(h: History): Planned[] {
  let now = 0;
  // Go がいま出している画像と、いちばん新しい画像の番号。
  let go: number | null = h.none ? null : 0;
  let last = 0;
  // 画面に出ている画像。since は届いた時刻、phase は、読み込み中・描いている・知らせた。
  let on: { k: number; since: number; phase: "loading" | "painting" | "told" } | null = null;
  let shapes = 0;
  let announced = h.none;
  // 画面が知っている（届いたか、閉じてもらった）画像のうち、いちばん新しいもの。
  let known = -1;
  // 返事を待つ質問。first は起動時のもの。
  const asks: { first: boolean; image: number | null; known: number }[] = [{ first: true, image: go, known }];
  const loads: number[] = [];
  let closing: number | null = null;
  const ready: number[] = [];
  const closed: number[] = [];
  const shut = (k: number) => {
    closed.push(k);
    if (go === k) go = null;
  };
  return timed(h).map(({ op, soon, ms }) => {
    const states: State[] = [];
    const arrive = (k: number) => {
      if (k <= known) {
        states.push(on === null ? "arrives after closing" : on.k === k ? "same image twice" : "late answer after a newer image");
        return;
      }
      if (on && on.phase !== "told") states.push(on.phase === "loading" ? "replaced while loading" : "replaced before painting");
      if (asks.some((a) => !a.first)) states.push("arrives while asking");
      known = k;
      on = { k, since: now, phase: "loading" };
      shapes = 0;
      loads.push(k);
    };
    const load = (k: number | undefined, state: State) => {
      if (k === undefined) return;
      loads.splice(loads.indexOf(k), 1);
      if (on?.k !== k) return void states.push("old load ends");
      if (on.phase !== "loading") return;
      on.phase = "painting";
      states.push(state);
    };
    if (op === "answer" || op === "lose") {
      const ask = asks.shift();
      if (ask && op === "lose") states.push("asking fails");
      else if (ask?.first) ask.image !== null && arrive(ask.image);
      else if (ask) {
        if (ask.image === null) states.push("nothing to close");
        // 聞いているあいだに画像が届いていたら閉じない。もう閉じたものも、もう一度は閉じない。
        else if (ask.image > known && on === null) {
          known = ask.image;
          states.push("closed unseen");
          shut(ask.image);
        }
      }
    } else if (op === "event") {
      if (!announced) arrive(0);
      announced = true;
    } else if (op === "take") {
      go = ++last;
      announced = true;
      arrive(last);
    } else if (op === "loaded") load(loads.at(-1), "loaded");
    else if (op === "broken") load(loads.at(-1), "load fails");
    else if (op === "oldLoaded") load(loads[0], "loaded");
    else if (op === "draw") on && shapes++;
    else if (op === "esc" || op === "close") {
      if (on) {
        if (on.phase !== "told") states.push(on.phase === "loading" ? "closed while loading" : "closed before painting");
        closing = on.k;
        on = null;
        shapes = 0;
      } else {
        if (asks.some((a) => !a.first)) states.push("asked twice");
        asks.push({ first: false, image: go, known });
      }
    }
    now += ms;
    if (!soon) {
      if (closing !== null) shut(closing);
      closing = null;
      if (on?.phase === "loading" && now - on.since >= LOAD_MS) {
        states.push("load never ends");
        on.phase = "painting";
      }
      if (on?.phase === "painting") {
        ready.push(on.k);
        on.phase = "told";
      }
    }
    return { states, seen: { image: on?.k ?? null, shapes, ready: [...ready], closed: [...closed] } };
  });
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
// Go に知らせた瞬間のこと。image は画面の画像、frames は、画像が落ち着いてから（閉じるなら、空になってから）始まったフレームの数、ms はそこからの時間。
type Told = { token: number; image: number | null; frames: number; ms: number };
let token = 300_000;

async function driver(h: History, observe: Observe) {
  vi.useFakeTimers();
  const first = (token += 100);
  const shotAt = (k: number) => ({ ...SHOT, id: `shot-${first + k}`, url: `/plugin/screenshot/image/shot-${first + k}`, token: first + k });
  const { EditorShot, EditorReady, EditorClose } = backend.handlers;
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const realFrame = globalThis.requestAnimationFrame;
  let screen: EditorScreen | null = null;
  // フレームが始まった時刻。
  const frames: number[] = [];
  let watching = true;
  const watch = () => {
    frames.push(Date.now());
    if (watching) realFrame(watch);
  };
  if (h.hidden) globalThis.requestAnimationFrame = () => 0;
  else realFrame(watch);
  let go: number | null = h.none ? null : 0;
  let last = 0;
  let announced = h.none;
  const asks: { image: number | null; resolve: (shot: ReturnType<typeof shotAt> | null) => void; reject: (reason: unknown) => void }[] = [];
  backend.handlers.EditorShot = () => {
    const image = go;
    return new Promise((resolve, reject) => asks.push({ image, resolve, reject }));
  };
  const imageOn = () => {
    const src = document.querySelector("#shot")?.getAttribute("src") ?? null;
    return src === null ? null : Number(/shot-(\d+)$/.exec(src)?.[1]) - first;
  };
  // 画像ごとの、読み込みが終わった（か、上限になった）時刻と、画面が空になった時刻。
  const settledAt = new Map<number, number>();
  let blankAt = 0;
  const told = (k: number, since: number): Told => ({ token: k, image: imageOn(), frames: frames.filter((t) => t > since).length, ms: Date.now() - since });
  const ready: Told[] = [];
  const closed: Told[] = [];
  backend.handlers.EditorReady = (t) => void ready.push(told(t - first, settledAt.get(t - first) ?? Infinity));
  backend.handlers.EditorClose = (t) => {
    closed.push(told(t - first, blankAt));
    if (go === t - first) go = null;
  };
  const loads: { k: number; resolve: () => void; reject: (reason: unknown) => void }[] = [];
  const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(() => {
    const k = imageOn()!;
    settledAt.set(k, Date.now() + LOAD_MS);
    return new Promise((resolve, reject) => loads.push({ k, resolve, reject }));
  });
  // esc はコピーしてから閉じる。ここでは、コピーがその場で終わるようにする（途中のことは editor-images.oracle.test.tsx が見る）。
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["png"], { type: "image/png" })));
  try {
    screen = await openEditor(backend, null);
    const s = screen;
    blankAt = Date.now();
    let cell = 0;
    for (const [i, { op, ms }] of timed(h).entries()) {
      const before = imageOn();
      const load = (at: number, ok: boolean) => {
        const [entry] = loads.splice(at, 1);
        if (!entry) return;
        settledAt.set(entry.k, Math.min(settledAt.get(entry.k)!, Date.now()));
        ok ? entry.resolve() : entry.reject(new Error("読めない"));
      };
      if (op === "answer" || op === "lose") {
        const ask = asks.shift();
        if (op === "lose") ask?.reject(new Error("聞けない"));
        else ask?.resolve(ask.image === null ? null : shotAt(ask.image));
      } else if (op === "event") {
        if (!announced) s.shot(shotAt(0));
        announced = true;
      } else if (op === "take") {
        go = ++last;
        announced = true;
        s.shot(shotAt(last));
      } else if (op === "loaded") load(loads.length - 1, true);
      else if (op === "broken") load(loads.length - 1, false);
      else if (op === "oldLoaded") load(0, true);
      else if (op === "draw") {
        s.key("r", { code: "KeyR" });
        flush();
        const [x, y] = [20 + (cell % 6) * 130, 20 + Math.floor(cell / 6) * 140];
        cell++;
        s.drag([x, y], [x + 80, y + 80]);
      } else if (op === "esc") s.key("Escape", { code: "Escape" });
      else if (op === "close") backend.emit("editor-close", undefined);
      flush();
      // 時計を進めずに、esc のコピーを終わらせる。
      await vi.advanceTimersByTimeAsync(0);
      if (before !== null && imageOn() === null) blankAt = Date.now();
      await vi.advanceTimersByTimeAsync(ms);
      flush();
      observe(`step ${i + 1}`, { image: imageOn(), shapes: s.drawn().length, ready: ready.map((t) => t.token), closed: closed.map((t) => t.token) } satisfies Seen);
    }
    observe("told", { ready, closed });
  } finally {
    watching = false;
    screen?.dispose();
    globalThis.requestAnimationFrame = realFrame;
    Object.assign(backend.handlers, { EditorShot, EditorReady, EditorClose });
    decode.mockRestore();
    toBlob.mockRestore();
    errors.mockRestore();
    vi.useRealTimers();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => object) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: { ...(o.value as object), ...change(o.value) } } : o));

// 「!」で終わる出来事のあとは、描き終える前に次の出来事が来る。
const steps = (...ops: (Op | `${Op}!`)[]): Step[] => ops.map((op) => ({ op: op.replace("!", "") as Op, soon: op.endsWith("!") }));
const prefixed = (name: string, enters: State[], prefix: Step[], start: Partial<History> = {}) => ({
  name,
  enters,
  build: (g: History): History => ({ ...g, none: false, ...start, steps: [...prefix, ...g.steps].slice(0, MAX_OPS) }),
});
// owns は、法則ごとに直接書く（gap チェックは、ここにまとめて書いた owns を読めない）。
const COMMON = {
  resolve: (h: History) => h,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (h: History) => new Set<string>(simulate(h).flatMap((p) => p.states)),
};
const historyArb: fc.Arbitrary<History> = fc.record({
  hidden: fc.boolean(),
  none: fc.oneof({ weight: 4, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
  steps: fc.array(fc.record({ op: fc.constantFrom(...OPS), soon: fc.boolean() }), { minLength: 1, maxLength: MAX_OPS }),
});
const histories = (constructed: ReturnType<typeof prefixed>[]) => {
  const states = [...new Set(constructed.flatMap((c) => c.enters))];
  return { arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 20, fixedSeeds: [1], bases: 1, constructed, fixed: [] };
};
// 段階ごとに、見る項目だけを比べる。
const compare = (law: string, keys: (keyof Seen)[], trace: ReadonlyArray<Observation>, expected: Planned[], message: string) => {
  const only = (seen: Seen | undefined) => seen && Object.fromEntries(keys.map((key) => [key, seen[key]]));
  for (const [i, { seen }] of expected.entries()) {
    const verdict = differs(`step ${i + 1}`, law, only(valueAt(trace, `step ${i + 1}`) as Seen | undefined), only(seen), message);
    if (verdict) return verdict;
  }
  return null;
};
// Go に知らせるまでの待ち。見えていれば、2フレームが始まるのを待ち（あいだに1回描かれる）、すぐに知らせる。隠れていれば、待ちすぎない。
const waited = (at: string, law: string, h: History, t: Told): Verdict | null => {
  if (h.hidden) return t.ms <= 150 ? null : violation(at, `隠れているのに ${t.ms}ms も待った`, law);
  if (t.frames < 2) return violation(at, `描かれる前に知らせた（始まったフレームは ${t.frames}）`, law);
  return t.ms <= 60 ? null : violation(at, `描き終えてから知らせるまでに ${t.ms}ms かかった`, law);
};

oracleProperty({
  ...COMMON,
  id: "newest image stays",
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "起動時に聞いた返事と Go からの \"shot\" が、どんな順で、どれだけ遅れて届いても、画面に出るのは、届いた中でいちばん新しい番号の画像。それより古い画像や、もう出ている画像が届いても、画面も、描いた注釈も変わらない。閉じた画像は、受け取れないまま閉じたものも、あとから届いても出ない。",
    authority:
      "editor.go「Token は、出すたびに進める番号」と、editor の説明（同じ画像を \"shot\" でも渡し、EditorShot でも取りに来させる）; editor.test.tsx「Go から次の画像が届いたら、それに替えて、注釈と取り消しの履歴を捨てる」「待つあいだに次の画像が来たら、古い番号では呼ばない」。遅れて届いた古い画像を出さないことは、委ねられた判断",
    limits: "Go からの \"shot\" どうしは、出した順に届くとする。出来事のあいだは 5ms か 240ms 以上あける。注釈は数だけを見る。",
  },
  histories: histories([
    prefixed("a late answer after a newer image", ["late answer after a newer image"], steps("take", "loaded", "draw", "answer", "loaded")),
    prefixed("the event, then the answer", ["same image twice"], steps("event", "loaded", "draw", "answer")),
    prefixed("the answer, then the event", ["same image twice"], steps("answer", "loaded", "draw", "event")),
    prefixed("closed unseen, then the event", ["asking fails", "closed unseen", "arrives after closing"], steps("lose", "esc", "answer", "event")),
    prefixed("closed, then the event", ["arrives after closing"], steps("answer", "esc", "event")),
  ]),
  check: (_, trace, expected) => compare("newest image stays", ["image", "shapes"], trace, expected, "いちばん新しい画像か、その注釈が、残っていない") ?? pass,
  calibrations: [
    { name: "遅れて届いた返事で、前の画像に戻る", law: "newest image stays", history: { constructed: "a late answer after a newer image" }, corrupt: corrupt("step 4", () => ({ image: 0, shapes: 0 })) },
    { name: "同じ画像がもう一度届いて、注釈が消える", law: "newest image stays", history: { constructed: "the event, then the answer" }, corrupt: corrupt("step 4", () => ({ shapes: 0 })) },
    { name: "閉じた画像が、また出る", law: "newest image stays", history: { constructed: "closed, then the event" }, corrupt: corrupt("step 3", () => ({ image: 0 })) },
  ],
});

oracleProperty({
  ...COMMON,
  id: "ready once painted",
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "画像が届くたびに、その画像の読み込みが終わり（失敗でも、終わらないまま 1.5 秒たっても）、描かれてから、その番号で EditorReady を 1 回だけ呼ぶ。読み込みを待つあいだは呼ばない。その前に次の画像に替わったり閉じたりしたら、その番号では呼ばない。ウィンドウが見えていれば描き終えてすぐに、隠れていてフレームが進まなければ 0.15 秒以内に呼ぶ。",
    authority:
      "editor.test.tsx「画像の読み込みを待ってから EditorReady を呼ぶ。待つあいだに次の画像が来たら、古い番号では呼ばない」「画像を読み込めなくても EditorReady を呼ぶ」「画像の読み込みが終わらなくても、1.5 秒で EditorReady を呼ぶ」「ウィンドウが隠れていて描画が進まなくても、EditorReady と EditorClose を呼ぶ」「閉じたあとに画像の読み込みが終わっても、EditorReady は呼ばない」; editor.go（描き終えて EditorReady を呼んだら見せる）。「すぐに」を 60ms とするのは、委ねられた判断",
    limits: "「描かれた」は、フレームが2回始まったことで見る。読み込みの上限の前後 25ms に起きる出来事は見ない。",
  },
  histories: histories([
    prefixed("loaded in view", ["loaded"], steps("answer", "draw", "loaded"), { hidden: false }),
    prefixed("loaded while hidden", ["loaded"], steps("answer", "loaded"), { hidden: true }),
    prefixed("a broken image", ["load fails"], steps("answer", "broken"), { hidden: false }),
    prefixed("a load that never ends", ["load never ends", "old load ends"], steps("answer", "wait", "take", "oldLoaded", "wait"), { hidden: false }),
    prefixed("replaced", ["replaced while loading", "old load ends", "replaced before painting"], steps("answer", "take", "oldLoaded", "loaded!", "take", "loaded")),
    prefixed("closed too soon", ["closed while loading", "old load ends", "closed before painting"], steps("answer", "esc", "oldLoaded", "take", "loaded!", "esc")),
  ]),
  check: (h, trace, expected) => {
    const verdict = compare("ready once painted", ["ready"], trace, expected, "EditorReady を呼ぶ番号か、呼ぶときが違う");
    if (verdict) return verdict;
    for (const t of (valueAt(trace, "told") as { ready: Told[] }).ready) {
      if (t.image !== t.token) return violation("told", `画像 ${t.image} が出ているのに、${t.token} の番号で知らせた`, "ready once painted");
      const late = waited("told", "ready once painted", h, t);
      if (late) return late;
    }
    return pass;
  },
  calibrations: [
    { name: "読み込みを待たずに知らせる", law: "ready once painted", history: { constructed: "loaded in view" }, corrupt: corrupt("step 1", () => ({ ready: [0] })) },
    { name: "描かれる前に知らせる", law: "ready once painted", history: { constructed: "loaded in view" }, corrupt: corrupt("told", (v) => ({ ready: v.ready.map((t: Told) => ({ ...t, frames: 1 })) })) },
    { name: "描き終えても、120ms 待ってから知らせる", law: "ready once painted", history: { constructed: "loaded in view" }, corrupt: corrupt("told", (v) => ({ ready: v.ready.map((t: Told) => ({ ...t, ms: 120 })) })) },
    { name: "替わった前の画像の番号で知らせる", law: "ready once painted", history: { constructed: "replaced" }, corrupt: corrupt("step 3", () => ({ ready: [0] })) },
    { name: "隠れていると、知らせない", law: "ready once painted", history: { constructed: "loaded while hidden" }, corrupt: corrupt("step 2", () => ({ ready: [] })) },
  ],
});

oracleProperty({
  ...COMMON,
  id: "closes what is showing",
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "esc か Go からの「閉じる」で、画像が出ていれば、空の画面が描かれてから、その番号で EditorClose を呼ぶ。画像を受け取れていなければ、Go がいま出している画像を聞いて、その番号で呼ぶ。ただし、聞いているあいだに画像が届いたら閉じず、Go が何も出していないか、聞けなければ、何もしない。どの番号でも、呼ぶのは 1 回だけ。",
    authority:
      "editor.test.tsx「画像を受け取れていない画面でも、…で、Go がいま出している画像を閉じてもらう」「画像を受け取れていない画面で esc を続けて押しても、EditorClose は 1 回だけ」「画像を受け取れていなくて、Go も何も出していなければ、esc では何もしない」「Go にいま出している画像を聞いているあいだに画像が届いたら、その画像は閉じない」「Go にいま出している画像を聞けなかったら、何もしない」「閉じている途中にもう一度 esc を押しても、EditorClose は 1 回だけ」",
    limits: "esc のコピーは、その場で成功するとする（返事を待つあいだと、失敗したときは、コピーの返事の法則が受け持つ）。本物の Go は、閉じるとウィンドウごと捨てる。ここでは、閉じたあとの画面にも次の画像を渡して、続きを見る。",
  },
  histories: histories([
    prefixed("closed unseen, twice", ["asked twice", "closed unseen"], steps("lose", "esc", "close", "answer", "answer")),
    prefixed("an image arrives while asking", ["arrives while asking"], steps("lose", "esc", "take", "answer")),
    prefixed("the first answer arrives while asking", ["arrives while asking"], steps("esc", "answer", "answer")),
    prefixed("nothing to close", ["nothing to close"], steps("answer", "esc", "answer"), { none: true }),
    prefixed("asked while closing", ["closed while loading"], steps("answer", "esc!", "esc", "answer")),
    prefixed("asking fails", ["asking fails"], steps("lose", "esc", "lose", "esc", "answer")),
    prefixed("closed while hidden", ["closed while loading"], steps("answer", "close"), { hidden: true }),
  ]),
  check: (h, trace, expected) => {
    const verdict = compare("closes what is showing", ["closed"], trace, expected, "EditorClose を呼ぶ番号か、呼ぶときが違う");
    if (verdict) return verdict;
    // 画面に出ていたものを閉じたときだけ、空の画面が描かれるのを待つ。
    const shown = new Set(expected.map(({ seen }) => seen.image));
    for (const t of (valueAt(trace, "told") as { closed: Told[] }).closed) {
      const late = shown.has(t.token) && t.image === null ? waited("told", "closes what is showing", h, t) : null;
      if (late) return late;
    }
    return pass;
  },
  calibrations: [
    { name: "聞いているあいだに届いた画像を閉じる", law: "closes what is showing", history: { constructed: "the first answer arrives while asking" }, corrupt: corrupt("step 3", () => ({ closed: [0] })) },
    { name: "同じ番号で 2 回閉じる", law: "closes what is showing", history: { constructed: "closed unseen, twice" }, corrupt: corrupt("step 5", () => ({ closed: [0, 0] })) },
    { name: "受け取れていない画像を閉じられない", law: "closes what is showing", history: { constructed: "closed unseen, twice" }, corrupt: corrupt("step 4", () => ({ closed: [] })) },
  ],
});
