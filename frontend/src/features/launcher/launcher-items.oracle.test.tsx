/*
この oracle は、一覧の行とプレビューに、Go の渡したものがそのまま出ることと、読めない画像や読みかけの画像を見せないことの約束を受け持つ。
受け持つコードは result-list.tsx の ResultList と RowImage、preview.tsx の Preview と PreviewImage。どの行を選ぶか、いつ取り直すかは launcher.oracle.test.tsx が受け持つ。

```ts
アイコンのある行                   // → アイコンが出る。なければサムネイル、それもなければ記号
コピー元と時刻のある項目を選ぶ       // → プレビューの下に「Safari からコピー、5分前」
行の画像を読めなかった              // → その画像は出さない。別の画像に替わったら、出す
プレビューの画像を読み終わる         // → 描く用意ができるまでは、まだ出さない
```

読み終わった画像を、なぜすぐに出さないのか。大きい画像は、読み終わってから描けるまでに時間がかかり、そのあいだは、影だけの空の枠が見える。
だから、描く用意（decode）ができてから出す。ただし、用意を断られても、読み終わった画像は描けるので、出す。

- 渡されたもの（given facts）: 行の画像・題・副題・時刻と、プレビューの下のコピー元・時刻・大きさ
- 画像の段（image stages）: 読みかけ、読み終わり、用意ができた、読めなかった

モデルは、渡されたものから出るはずの文字を作り、画像は、いまどの段にいるかだけを持つ。画像の知らせ（load と error と decode の返事）は、
テストの環境では起きないので、ドライバーが並びのとおりに起こす。画像を替えると別の画像になり、前の画像に遅れて届いた返事は、何も変えない。
画面が落ちたことも記録し、どの約束も、落ちたら破れたものとする。
*/
import { vi } from "vitest";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import type { Item } from "../../api/wails";
import { openScreen } from "../../test/screen";
import { backend } from "../../test/setup";

type Observe = (checkpoint: string, value: unknown) => void;
const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, by: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) => trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: by(o.value) } : o));
// 画面が落ちたことも、起きたこととして残す。
const recorded = <H,>(drive: (h: H, observe: Observe) => Promise<void>) => async (h: H, observe: Observe) => {
  vi.useFakeTimers();
  try {
    await drive(h, observe);
  } catch (reason) {
    observe("fell", String(reason));
  } finally {
    vi.useRealTimers();
  }
};
const fell = (trace: ReadonlyArray<Observation>, law: string) => differs("fell", law, valueAt(trace, "fell") ?? null, null, "画面が落ちた");

// ── 渡されたもの ───────────────────────────────────────────

const PARTS = ["icon", "thumb", "glyph", "subtitle", "time"] as const;
type Part = (typeof PARTS)[number];
// parts は、選んでいる行にあるもの。left と right は、プレビューの中身に付いてくるもの。arrived は、中身が届いたか。
type Given = { view: "launcher" | "clipboard"; parts: Part[]; left: boolean; right: boolean; arrived: boolean };
const SUBSETS = Array.from({ length: 2 ** PARTS.length }, (_, n) => PARTS.filter((_, i) => n & (2 ** i)));
const FLAGS = [false, true];
const GIVEN: Given[] = [
  ...SUBSETS.map((parts): Given => ({ view: "launcher", parts, left: false, right: false, arrived: false })),
  ...[[], ["time"], ["thumb", "time"]].flatMap((parts) => FLAGS.flatMap((left) => FLAGS.flatMap((right) => FLAGS.map((arrived): Given => ({ view: "clipboard", parts: parts as Part[], left, right, arrived }))))),
];
const AGE = 5 * 60_000 + 1000;
const [LEFT, RIGHT, WHEN] = ["Safari からコピー", "7 文字", "5分前"];

function factsOf({ view, parts, left, right, arrived }: Given) {
  const has = (part: Part) => parts.includes(part);
  const time = has("time") ? WHEN : null;
  return {
    row: { lead: has("icon") ? "/icon" : has("thumb") ? "/thumb" : has("glyph") ? "M9 9" : null, texts: ["題", ...(has("subtitle") ? ["副題"] : []), ...(time ? [time] : [])], time },
    preview: view === "launcher" ? null : { source: [arrived && left ? LEFT : null, time].filter(Boolean).join("、"), size: arrived && right ? RIGHT : "" },
  };
}

async function showGiven({ view, parts, left, right, arrived }: Given, observe: Observe) {
  const all: Record<Part, string> = { icon: "/icon", thumb: "/thumb", glyph: "M9 9", subtitle: "副題", time: new Date(Date.now() - AGE).toISOString() };
  const item: Item = { plugin: "p", id: "1", title: "題", ...Object.fromEntries(parts.map((p) => [p, all[p]])) };
  backend.handlers.Search = () => [item];
  backend.handlers.Preview = () => (arrived ? { text: "中身", ...(left && { left: LEFT }), ...(right && { right: RIGHT }) } : new Promise(() => {}));
  const screen = await openScreen(backend, view);
  try {
    const [lead, ...texts] = [...screen.rows()[0].children];
    observe("given", {
      row: { lead: lead.querySelector("img")?.getAttribute("src") ?? lead.querySelector("path")?.getAttribute("d") ?? null, texts: texts.map((el) => el.textContent), time: screen.rows()[0].querySelector("time")?.textContent ?? null },
      preview: view === "launcher" ? null : { source: screen.text("#meta-source"), size: screen.text("#meta-size") },
    });
  } finally {
    screen.dispose();
  }
}

oracleProperty({
  id: "given facts",
  resolve: (h: Given) => h,
  model: factsOf,
  driver: recorded(showGiven),
  label: (h: Given) => `${h.view}, ${h.parts.join("・") || "題だけ"}${h.view === "clipboard" ? `, ${h.arrived ? "届いた" : "待つ"}${h.left ? "・コピー元" : ""}${h.right ? "・大きさ" : ""}` : ""}`,
  reached: (h: Given) => new Set([h.view, h.arrived ? "arrived" : "waiting", ...h.parts]),
  owns: ["src/features/launcher/result-list.tsx#ResultList", "src/features/launcher/result-list.tsx#RowImage", "src/features/launcher/preview.tsx#Preview"],
  law: {
    statement:
      "どの行にも、Go の渡したアイコン、なければサムネイル、なければ記号が出て、そのあとに題と、あれば副題と経過した時間が並ぶ。プレビューの下には、左にコピー元と経過した時間が「、」でつながって出て（片方だけなら、それだけ。どちらもなければ、何も出さない）、右に大きさが出る。中身が届くまでは、経過した時間だけが出る。",
    authority: "Decision by togana (GitHub togana), 2026-12-27: 行にはアイコン、なければサムネイル、なければ記号と、題・副題・時間が出て、プレビューの下にはコピー元・時間・大きさが出る; app.test.tsx「行には、アイコン・サムネイル・記号のどれかと、題・副題・検索した時点からの経過を出す」「返事が来るまでは行の題を出し、来たら中身と、コピー元・経過・大きさを出す」",
    limits: "同じ行を取り直すあいだに何が出るかと、時間をいつから数えるかは、launcher.oracle.test.tsx が見る。",
  },
  histories: { enumerated: GIVEN, states: ["launcher", "clipboard", "arrived", "waiting", ...PARTS], measured: [] },
  check: (_, trace, expected) => fell(trace, "given facts") ?? differs("given", "given facts", valueAt(trace, "given"), expected, "渡されたものと違うものが出ている") ?? pass,
  calibrations: [
    { name: "アイコンがあるのに、サムネイルを出す", law: "given facts", history: { enumerated: 3 }, corrupt: corrupt("given", (v) => ({ ...v, row: { ...v.row, lead: "/thumb" } })) },
    { name: "中身が届く前から、コピー元を出す", law: "given facts", history: { enumerated: GIVEN.findIndex((h) => h.left && !h.arrived && h.parts.length === 1) }, corrupt: corrupt("given", (v) => ({ ...v, preview: { ...v.preview, source: `${LEFT}、${WHEN}` } })) },
  ],
});

// ── 画像の段 ─────────────────────────────────────────────

// row は、行の画像。broke は読めなかった知らせ、same と other は、同じ画像か別の画像で検索し直した結果が届く。
// preview は、プレビューの画像。read は読み終わった知らせ、ready と refused は描く用意の返事、late は、前の画像の用意の返事が遅れて届く。move は、もう 1 つの画像の行へ移る。
const STEPS = { row: ["broke", "same", "other"], preview: ["read", "broke", "ready", "refused", "late", "move"] } as const;
type Step = (typeof STEPS)["row" | "preview"][number];
type Stage = "waiting" | "read" | "seen" | "broken";
type Pictures = { place: "row"; kind: "icon" | "thumb"; steps: Step[] } | { place: "preview"; steps: Step[] };

// 画像の移り変わり。起きない知らせ（読めなかった画像の読み終わりなど）なら null。pending は、用意の返事を待ったまま離れた画像があるか。
type State = { at: number; stage: Stage; pending: boolean; broken: number | null };
const START: State = { at: 0, stage: "waiting", pending: false, broken: null };
function next(place: "row" | "preview", s: State, step: Step): State | null {
  if (place === "row") {
    if (step === "broke") return s.broken === s.at ? null : { ...s, broken: s.at };
    return step === "other" ? { ...s, at: 1 - s.at } : s;
  }
  if (step === "move") return { ...START, at: 1 - s.at, pending: s.pending || s.stage === "read" };
  if (step === "late") return s.pending ? { ...s, pending: false } : null;
  if (step === "read" || step === "broke") return s.stage === "waiting" ? { ...s, stage: step === "read" ? "read" : "broken" } : null;
  return s.stage === "read" ? { ...s, stage: "seen" } : null;
}
const walk = (place: "row" | "preview", steps: Step[]) => steps.reduce<State[]>((all, step) => [...all, next(place, all.at(-1)!, step)!], [START]);
// 起きうる並びを、DEPTH 個まですべて。
const DEPTH = 4;
const legal = (place: "row" | "preview", steps: Step[] = [], s = START): Step[][] =>
  steps.length === DEPTH ? [steps] : STEPS[place].flatMap((step) => { const to = next(place, s, step); return to ? legal(place, [...steps, step], to) : []; });
const PICTURES: Pictures[] = [
  ...(["icon", "thumb"] as const).flatMap((kind) => legal("row").map((steps): Pictures => ({ place: "row", kind, steps }))),
  ...legal("preview").map((steps): Pictures => ({ place: "preview", steps })),
];
const seenOf = (h: Pictures) => walk(h.place, h.steps).map((s) => (h.place === "row" ? (s.broken === s.at ? null : `/${s.at}`) : s.stage === "seen" ? `/${s.at}` : null));

async function stepThrough(h: Pictures, observe: Observe) {
  let at = 0;
  const items = (): Item[] => (h.place === "row" ? [{ plugin: "p", id: "1", title: "題", [h.kind]: `/${at}` }] : [0, 1].map((n) => ({ plugin: "p", id: `${n}`, title: "題", thumb: "/thumb" })));
  backend.handlers.Search = items;
  backend.handlers.Preview = (_plugin, id) => ({ image: `/${id}` });
  type Decode = { img: Element; done: () => void; refuse: (reason: Error) => void };
  let decodes: Decode[] = [];
  const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (this: HTMLImageElement) {
    return new Promise((done, refuse) => decodes.push({ img: this, done, refuse }));
  });
  const screen = await openScreen(backend, h.place === "row" ? "launcher" : "clipboard");
  const image = () => (h.place === "row" ? screen.rows()[0] : screen.$("#preview-body")!).querySelector("img");
  const answer = (mine: boolean, how: "done" | "refuse") => {
    const [now, rest] = [decodes.filter((d) => (d.img === image()) === mine), decodes.filter((d) => (d.img === image()) !== mine)];
    decodes = rest;
    now.forEach((d) => d[how](new Error("断る")));
  };
  const look = (i: number) => observe(`step ${i}`, image() && !image()!.hidden ? image()!.getAttribute("src") : null);
  try {
    look(0);
    for (const [i, step] of h.steps.entries()) {
      if (step === "broke" || step === "read") image()?.dispatchEvent(new Event(step === "read" ? "load" : "error"));
      else if (step === "ready" || step === "refused") answer(true, step === "ready" ? "done" : "refuse");
      else if (step === "late") answer(false, "done");
      else if (step === "move") screen.key((at = 1 - at) ? "ArrowDown" : "ArrowUp");
      else {
        if (step === "other") at = 1 - at;
        backend.emit("changed", "launcher");
      }
      for (let n = 0; n < 8; n++) await Promise.resolve();
      look(i + 1);
    }
  } finally {
    decode.mockRestore();
    screen.dispose();
  }
}

const nameOf = (h: Pictures) => `${h.place === "row" ? h.kind : "preview"}: ${h.steps.join(" ")}`;
const pictureAt = (name: string) => ({ enumerated: PICTURES.findIndex((h) => nameOf(h) === name) });
oracleProperty({
  id: "image stages",
  resolve: (h: Pictures) => h,
  model: seenOf,
  driver: recorded(stepThrough),
  label: nameOf,
  reached: (h: Pictures) => new Set([h.place === "row" ? h.kind : "preview", ...h.steps]),
  owns: ["src/features/launcher/result-list.tsx#RowImage", "src/features/launcher/preview.tsx#Preview", "src/features/launcher/preview.tsx#PreviewImage"],
  law: {
    statement:
      "行のアイコンとサムネイルは、読めなかったら、別の画像に替わるまで出さない。プレビューの画像は、読み終わって、描く用意ができるまで出さない。用意を断られても、読み終わっていれば出す。読めなかった画像は出さない。行を移ったら、その行の画像を初めから待ち、前の画像に遅れて届いた返事では、何も出さない。",
    authority: "Decision by togana (GitHub togana), 2026-12-27: プレビューの画像は、読み終わって描く用意ができるまで出さず、読めなかった画像は、別の画像に替わるまで出さない; app.test.tsx「読み終わっても、描ける用意ができるまでは出さない」「読み終わった画像は、decode() を断られても出す」「読めなかった画像は出さず、次に選んだ画像は出す」",
    limits: "出ているかは、画像の要素があり、隠れていない（hidden でない）ことで見る。起きうる並びを、4 つまでの知らせと操作についてすべて試す。閉じて開き直したあとに、読めなかった画像をもう一度読むかは決めない。",
  },
  histories: { enumerated: PICTURES, states: ["icon", "thumb", "preview", ...new Set([...STEPS.row, ...STEPS.preview])], measured: [] },
  check: (_, trace, expected) => {
    const lost = fell(trace, "image stages");
    if (lost) return lost;
    for (const [i, want] of expected.entries()) {
      const verdict = differs(`step ${i}`, "image stages", valueAt(trace, `step ${i}`), want, "見せてはいけない画像が見えているか、出るはずの画像が出ていない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "読み終わったら、用意を待たずに出す", law: "image stages", history: pictureAt("preview: read ready move read"), corrupt: corrupt("step 1", () => "/0") },
    { name: "用意を断られたら、出さない", law: "image stages", history: pictureAt("preview: read refused move read"), corrupt: corrupt("step 2", () => null) },
    { name: "行を移ると、前の画像の返事で、読みかけの画像が出る", law: "image stages", history: pictureAt("preview: read move late read"), corrupt: corrupt("step 3", () => "/1") },
    { name: "読めなかった画像を、検索し直すと、また出す", law: "image stages", history: pictureAt("icon: broke same same same"), corrupt: corrupt("step 2", () => "/0") },
  ],
});
