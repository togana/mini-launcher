/*
この oracle は、スクリーンショットの注釈画面の取り消し・やり直しの約束を受け持つ。約束は、注釈を入れたあと ⌘Z・⇧⌘Z で
見た目がどこへ戻るかと、帯の取り消し・やり直しのボタンが押せるかで、本番の画面にキーとポインタで操作して確かめる。
受け持つコードは src/features/editor/create-editor.ts#createEditor。

```ts
⌘Z                       // → 直前に見た目を変えた操作の、前の見た目に戻る
⇧⌘Z                      // → 取り消した順の逆にたどって戻る。見た目を変える新しい操作のあとは、やり直せない
動かして元の場所で離す → ⌘Z  // → その前の変更が取り消される（空振りしない）
打っている途中に ⌘Z         // → 入力欄の中の取り消し。注釈も履歴も変えない
打っている途中に帯の取り消し    // → 打った文字を確定してから、それを取り消す（やり直せば戻る）
次の画像が届く               // → 注釈も、取り消し・やり直しの履歴も空になる
↵                        // → コピーされる画像の注釈は、画面に見えている注釈と同じ
```

囲いをつかんで遠くへ動かし、ちょうど元の場所に戻して離したら、取り消しの履歴はどうなるか。見た目は何も変わっていない。
だから履歴も変わらず、次の ⌘Z は、その前に描いた囲いを消す。押しただけ・画面で 3px に満たない動き・同じ色の選び直し・
変えずに確定した打ち直し・端の段より先への文字の大きさの変更が、どれも履歴を増やさないのと同じ扱いになる。

取り消しは、3つで決まる。戻り先の積み上げ（過去の見た目）、進み先の積み上げ（取り消した見た目）、いまの見た目。
見た目を変えた操作だけが、いまの見た目を戻り先に積み、進み先を捨てる。⌘Z は戻り先から1段、⇧⌘Z は進み先から1段取り出す。

- 取り消し: どんな操作の並びのあとでも、⌘Z（帯のボタン、何も選んでいないときの ⌫ も同じ）は、直前に見た目を変えた操作の
  前の見た目に、図形の種類・位置・形・色・太さ・文字まで同じに戻す。戻り先がなければ何も変えない。取り消しのボタンは、
  戻り先があるときだけ押せる（docs/usage.md「取り消す / やり直す」、editor.test.tsx「⌘Z で新しいものから取り消し」
  「できないときは押せなくなる」）。打っている途中の ⌘Z・⇧⌘Z は入力欄に任せて注釈を変えず（editor.test.tsx「打っているあいだは、
  道具・色・取り消し・コピーのキーを入力欄に任せる」）、帯のボタンは、↵ やコピーのボタンと同じく打った文字を確定してから
  取り消す・やり直す。次の画像が届いたら、注釈も戻り先も進み先も捨てる（editor.test.tsx「Go から次の画像が届いたら、それに替えて、
  注釈と取り消しの履歴を捨てる」「文字を打っている途中で次の画像が届いたら、打ちかけを捨てる」）。
- やり直し: どんな操作の並びのあとでも、⇧⌘Z（帯のボタンも同じ）は、取り消した順の逆に見た目をたどって戻す。見た目を変える
  新しい操作は、進み先を捨てる。やり直しのボタンは、進み先があるときだけ押せる（editor.test.tsx「⇧⌘Z で取り消した順の
  逆にやり直す」「やり直せるものは捨てる」）。
- 何も変えない操作: 見た目を何も変えない操作は、どんな操作のあとでも、戻り先も進み先も変えない（create-editor.ts の restyle と
  resizeText の説明、editor.test.tsx「押しただけと、画面で 3px に満たない動きでは…取り消しの履歴も変えない」「変えずに
  確定したら、取り消しの履歴を増やさない」、動かして元に戻す場合は togana の判断）。破れると、⌘Z が見た目を変えずに空振りし、
  やり直せるはずのものが消える。
- コピー: どんな操作の並びのあとでも、↵ でコピーされる画像に焼き込まれる注釈は、そのとき画面に見えている注釈と同じ
  （docs/usage.md「注釈を入れた画像をコピーして閉じます」）。
- 例外を出さない: どんな操作の並びでも、画面は例外もコンソールのエラーも出さない。

モデルは見た目そのものを計算しない。法則が言うのは「どの時点の見た目に戻るか」なので、戻り先と進み先をチェックポイントの番号で
積み（ボタンで確定した文字の見た目は、まだ画面に出ていないので仮の番号で積み、初めて出たときの番号を覚える）、
操作ごとに、画面の見た目がどの番号の見た目と同じであるべきか（変える操作なら、ひとつ前と違うべきか）と、2つのボタンが
押せるべきかを予測する。どの操作が見た目を変えるかは、並びの組み立て（undo-model-oracle.ts）が操作の中身から決める。画像を
横 4・縦 3 のマスに分けて1マスに1つずつ図形を置き、マスの内側でだけ動かすので、つかむ場所が別の図形に当たらず、画像の端で
止まる動きも、端の囲いを外へ引く並びでしか起きない。ドライバーは、テストと同じ偽の canvas が描いた図形を見た目として読み、
ボタンの押せる・押せないを読む。チェックは操作ごとに比べる。表示の倍率は 1 と 0.5 を混ぜる（3px の判定は画面の px で決まる）。

図形がどこへ動くか（つかんだ場所が端から 16px 内側にとどまる、など）と、重なった図形のどれをつかむかは、この oracle では
確かめない。取り消しとは別の約束で、並びがマスの内側にとどまるのもそのため。テキストは1行、3文字まで、大きさは 36px まで。
打っている途中の取り消しは、新しく打ち始めた文字でだけ並びに入る（打ち直しの途中は入らない）。次の画像は、いまの画像と同じ大きさ。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, violation, type Observation, type Verdict } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor, type EditorScreen } from "../../test/screen";
import { backend } from "../../test/setup";
import { expectations, LABELS, MAX_STEPS, OPS, PARAM, simulate, TEXTS, ZOOMS, type Command, type History, type Step } from "./undo-model-oracle";

// ── 並び ─────────────────────────────────────────────────

const stepArb = fc.record({
  op: fc.constantFrom(...OPS),
  p: fc.integer({ min: 0, max: PARAM }),
  q: fc.integer({ min: 0, max: PARAM }),
  r: fc.integer({ min: 0, max: PARAM }),
  s: fc.integer({ min: 0, max: PARAM }),
});
const historyArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(...ZOOMS),
  steps: fc.array(stepArb, { minLength: 1, maxLength: MAX_STEPS }),
});

const S = (op: Step["op"], p = 0, q = 0, r = 0, s = 0): Step => ({ op, p, q, r, s });
// 決まった始まりのあとに、生成された並びを続ける（長さの上限を超えた分は落とす）。
const after = (prefix: Step[]) => (g: History): History => ({ zoom: g.zoom, steps: [...prefix, ...g.steps].slice(0, MAX_STEPS) });
const AB = TEXTS.indexOf("ab");
const BLANK = TEXTS.indexOf(" ");
// 囲いを描く（q = 1）。最初の空いたマスに置く。
const RECT = S("draw", 0, 1);

// ── 解決とモデル ───────────────────────────────────────────

type Plan = { history: History; zoom: number; steps: Command[][] };
const resolve = (history: History): Plan => ({ history, zoom: history.zoom, steps: simulate(history).map((s) => s.commands) });
const model = (plan: Plan) => expectations(simulate(plan.history));
type Expected = ReturnType<typeof model>;

// 並びに現れた場面。properties ごとに、要る場面（states）と数えるだけの場面（measured）に分ける。
const reachedOf = (plan: Plan) => new Set(simulate(plan.history).flatMap((s) => s.labels));
const split = (states: readonly string[]) => ({ states, measured: LABELS.filter((l) => !states.includes(l)) });

// ── ドライバー ─────────────────────────────────────────────

// 画面に見えている注釈。テストと同じく、座標の端数を落とす。
type Look = { view: unknown[]; canUndo: boolean; canRedo: boolean };
const round = <T,>(value: T): T => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v)));
const look = (screen: EditorScreen): Look => ({ view: round(screen.drawn()), canUndo: screen.canUndo(), canRedo: screen.canRedo() });

function run(screen: EditorScreen, command: Command, zoom: number) {
  if (command.t === "key") screen.key(command.key, { code: command.code, metaKey: !!command.meta, shiftKey: !!command.shift });
  else if (command.t === "press") screen.press(command.x * zoom, command.y * zoom);
  else if (command.t === "move") screen.moveTo(command.x * zoom, command.y * zoom);
  else if (command.t === "release") screen.release(command.x * zoom, command.y * zoom);
  else if (command.t === "dbl") screen.dblclick(command.x * zoom, command.y * zoom);
  else if (command.t === "click") screen.click(screen.$("#" + command.id)!);
  else if (command.t === "write") screen.write(command.text);
  // Solid は書き込みをまとめて反映するので、次の入力の前に反映させる（道具や色を替えたあとなど）。
  flush();
}

// 画像ごとに番号を替えて開く（Go の代わりは、閉じた番号の画像を二度と出さない）。
let token = 1000;

async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  let current = shot;
  const errors: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(" ")));
  const onError = (event: ErrorEvent) => void errors.push(String(event.message));
  window.addEventListener("error", onError);
  // 画面を開くところや見た目を読むところで投げた例外も、観測として残す（「エラーを出さない」の法則が判定する）。
  let screen: EditorScreen | null = null;
  try {
    screen = await openEditor(backend, shot);
    const opened = screen;
    screen.display.zoom = plan.zoom;
    observe("step 0", look(screen));
    plan.steps.forEach((commands, i) => {
      for (const command of commands) {
        try {
          // Go が次の画像を出す。番号を替えて送る（閉じるときは、いちばん新しい番号を添える）。
          if (command.t === "next") {
            current = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
            opened.shot(current);
          } else run(opened, command, plan.zoom);
        } catch (error) {
          errors.push(String(error));
        }
      }
      observe(`step ${i + 1}`, look(opened));
    });
    // ↵ でコピーして閉じる。コピーの画像は、閉じる前に作られる。
    const shown = round(screen.drawn());
    screen.key("Enter", { code: "Enter" });
    await vi.waitFor(() => {
      if (!backend.argsOf("EditorClose").some(([t]) => t === current.token)) throw new Error("まだ閉じていない");
    }, { timeout: 2000, interval: 2 });
    const output = screen.output();
    observe("copy", { shown, copied: output ? round(output.drawn.slice(1)) : null });
  } catch (error) {
    errors.push(String(error));
  } finally {
    try {
      screen?.dispose();
    } catch (error) {
      errors.push(String(error));
    }
    window.removeEventListener("error", onError);
    spy.mockRestore();
  }
  observe("errors", errors);
}

// ── チェック ─────────────────────────────────────────────

const looks = (trace: ReadonlyArray<Observation>) => trace.filter((o) => o.checkpoint.startsWith("step ")).map((o) => o.value as Look);
const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;

// 操作ごとの見た目の約束（同じであるべき見た目と同じか、変える操作なら、ひとつ前と違うか）。
function viewHolds(law: string, k: number, seen: Look[], e: Expected[number]): Verdict | undefined {
  const at = `step ${k}`;
  if (e.equals !== null) return differs(at, law, seen[k].view, seen[e.equals].view, `step ${e.equals} と同じ見た目であるべき`);
  if (e.differsFrom !== null && JSON.stringify(seen[k].view) === JSON.stringify(seen[e.differsFrom].view)) {
    return violation(at, `見た目を変える操作のはずが、step ${e.differsFrom} と同じ見た目のまま`, law);
  }
  if (e.adds !== null) {
    // ボタンで確定した文字の見た目は、打ち始める前の見た目に、テキストを1つ足したもの。
    const base = seen[e.adds].view;
    const now = seen[k].view;
    const last = now.at(-1) as { kind?: string } | undefined;
    if (now.length !== base.length + 1 || JSON.stringify(now.slice(0, -1)) !== JSON.stringify(base) || last?.kind !== "text") {
      return violation(at, `打った文字を確定した見た目のはずが、step ${e.adds} の見た目にテキストを1つ足したものになっていない`, law);
    }
  }
  return undefined;
}

function checkSteps(law: string, trace: ReadonlyArray<Observation>, expected: Expected, which: (e: Expected[number]) => boolean, flags: ("canUndo" | "canRedo")[]): Verdict {
  const seen = looks(trace);
  for (let k = 1; k < seen.length; k++) {
    const e = expected[k - 1];
    for (const flag of flags) {
      const verdict = differs(`step ${k}`, law, { [flag]: seen[k][flag] }, { [flag]: e[flag] });
      if (verdict) return verdict;
    }
    if (which(e)) {
      const verdict = viewHolds(law, k, seen, e);
      if (verdict) return verdict;
    }
  }
  return pass;
}

// 校正のための、壊した観測。k 番目の操作のあとの観測を、f で書き換える。
const corruptStep = (trace: ReadonlyArray<Observation>, k: number, f: (look: Look) => Look) =>
  trace.map((o) => (o.checkpoint === `step ${k}` ? { ...o, value: f(o.value as Look) } : o));
const viewOf = (trace: ReadonlyArray<Observation>, k: number) => (valueAt(trace, `step ${k}`) as Look).view;

const COMMON = { resolve, model, driver, timeout: 300_000 };
type Fixed = { name: string; history: History };
const generated = (states: readonly string[], constructed: { name: string; enters: string[]; prefix: Step[] }[], fixed: Fixed[] = []) => ({
  arbitrary: historyArb,
  ...split(states),
  runs: 20,
  fixedSeeds: [1],
  bases: 1,
  constructed: constructed.map((c) => ({ name: c.name, enters: c.enters, build: after(c.prefix) })),
  fixed,
});

// 見つけた欠陥の、いちばん小さい並び（図形やつまみを動かして元の場所で離すと、取り消しが1段積まれ、やり直し先が消えた）。
const MOVED_BACK_THEN_UNDO: Fixed = { name: "moved back, then undo", history: { zoom: 1, steps: [S("draw"), S("moveBack"), S("undo")] } };
const BACK_WHILE_REDO_PENDING: Fixed[] = [
  { name: "moved back while redo is pending", history: { zoom: 1, steps: [S("draw"), S("draw"), S("undo"), S("moveBack")] } },
  { name: "handle moved back while redo is pending", history: { zoom: 0.5, steps: [RECT, RECT, S("undo"), S("reshapeBack", 0, 3)] } },
  { name: "edge handle pulled out while redo is pending", history: { zoom: 1, steps: [S("draw", 0, 2), RECT, S("undo"), S("edgePull", 0, 1)] } },
];

// ── 法則 ─────────────────────────────────────────────────

const UNDO_STATES = [
  "undo",
  "undo via button",
  "undo via backspace",
  "nothing to undo",
  "undo key while typing",
  "undo via button while typing",
  "next image",
  "next image while typing",
];
oracleProperty({
  id: "undo",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、⌘Z（帯のボタン、何も選んでいないときの ⌫ も同じ）は、直前に見た目を変えた操作の前の見た目にぴったり戻し、戻り先がなければ何も変えない。取り消しのボタンは、戻り先があるときだけ押せる。打っている途中の ⌘Z は入力欄に任せて注釈を変えず、帯のボタンは打った文字を確定してから取り消す。次の画像が届いたら、注釈も戻り先も捨てる。",
    authority: "docs/usage.md「取り消す / やり直す」; editor.test.tsx「⌘Z で新しいものから取り消し、⇧⌘Z で取り消した順の逆にやり直す」「帯のボタンでも取り消し・やり直しができ、できないときは押せなくなる」「打っているあいだは、道具・色・取り消し・コピーのキーを入力欄に任せる」「Go から次の画像が届いたら、それに替えて、注釈と取り消しの履歴を捨てる」「文字を打っている途中で次の画像が届いたら、打ちかけを捨てる」; 打っている途中の帯のボタンが文字を確定してから取り消すことは、2026-12-14 に togana が並びに足すよう指示した",
    limits: "図形がどこへ動くかは見ない（見た目が変わったかと、戻った先が前の見た目と同じかだけを見る）。重なった図形と、打ち直しの途中の取り消しは並びにない。次の画像は、いまの画像と同じ大きさのものだけ。",
  },
  histories: generated(UNDO_STATES, [
    { name: "undo of a change", enters: ["undo"], prefix: [RECT, RECT, S("undo", 0, 0)] },
    { name: "undo by the button", enters: ["undo via button"], prefix: [RECT, S("undo", 0, 1)] },
    { name: "undo by backspace", enters: ["undo via backspace"], prefix: [RECT, S("undo", 0, 2)] },
    { name: "undo with nothing to undo", enters: ["nothing to undo"], prefix: [S("undo", 0, 0)] },
    { name: "undo key while typing", enters: ["undo key while typing"], prefix: [RECT, S("typeUndo", 0, 0, 0, AB)] },
    { name: "undo button while typing", enters: ["undo via button while typing"], prefix: [RECT, S("typeUndo", 0, 2, 0, AB)] },
    { name: "next image", enters: ["next image"], prefix: [RECT, RECT, S("undo"), S("next", 0, 0)] },
    { name: "next image while typing", enters: ["next image while typing"], prefix: [RECT, S("next", 0, 1, 0, AB)] },
  ], [MOVED_BACK_THEN_UNDO]),
  reached: reachedOf,
  check: (_, trace, expected) => checkSteps("undo", trace, expected, (e) => e.effect === "undo" || e.effect === "reset", ["canUndo"]),
  calibrations: [
    {
      name: "⌘Z が見た目を変えない",
      law: "undo",
      history: { constructed: "undo of a change" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, view: viewOf(trace, 2) })),
    },
    {
      name: "戻り先がないのに取り消しのボタンが押せる",
      law: "undo",
      history: { constructed: "undo with nothing to undo" },
      corrupt: (trace) => corruptStep(trace, 1, (l) => ({ ...l, canUndo: true })),
    },
    {
      name: "打っている途中に帯のボタンで取り消すと、打った文字が残る",
      law: "undo",
      history: { constructed: "undo button while typing" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, view: [...l.view, { kind: "text", text: "ab" }] })),
    },
    {
      name: "次の画像が届いても、前の注釈が残る",
      law: "undo",
      history: { constructed: "next image" },
      corrupt: (trace) => corruptStep(trace, 4, (l) => ({ ...l, view: viewOf(trace, 3) })),
    },
  ],
});

const REDO_STATES = ["redo", "redo via button", "nothing to redo", "redo discarded by a change", "redo key while typing", "redo via button while typing"];
oracleProperty({
  id: "redo",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、⇧⌘Z（帯のボタンも同じ）は、取り消した順の逆に見た目をたどって戻し、見た目を変える新しい操作は進み先を捨てる。やり直しのボタンは、進み先があるときだけ押せる。打っている途中の ⇧⌘Z は入力欄に任せ、帯のボタンは打った文字を確定してから（確定で進み先が消えれば、それ以上は進まない）やり直す。次の画像が届いたら、進み先も捨てる。",
    authority: "editor.test.tsx「⌘Z で新しいものから取り消し、⇧⌘Z で取り消した順の逆にやり直す」「押しただけと、画面で 3px に満たない動きでは…（3px 動かせば動き、やり直せるものは捨てる）」",
    limits: "取り消しの法則と同じ（図形がどこへ動くか、重なった図形、打ち直しの途中は見ない。次の画像は同じ大きさのものだけ）。",
  },
  histories: generated(REDO_STATES, [
    { name: "redo of an undo", enters: ["redo"], prefix: [RECT, S("undo"), S("redo", 0, 0)] },
    { name: "redo by the button", enters: ["redo via button"], prefix: [RECT, S("undo"), S("redo", 0, 1)] },
    { name: "redo with nothing to redo", enters: ["nothing to redo"], prefix: [S("redo", 0, 0)] },
    { name: "a change discards redo", enters: ["redo discarded by a change"], prefix: [RECT, S("undo"), RECT] },
    { name: "redo key while typing", enters: ["redo key while typing"], prefix: [RECT, S("undo"), S("typeUndo", 0, 1, 0, AB)] },
    { name: "redo button while typing", enters: ["redo via button while typing"], prefix: [RECT, S("undo"), S("typeUndo", 0, 3, 0, AB)] },
  ], BACK_WHILE_REDO_PENDING),
  reached: reachedOf,
  check: (_, trace, expected) => checkSteps("redo", trace, expected, (e) => e.effect === "redo", ["canRedo"]),
  calibrations: [
    {
      name: "⇧⌘Z が見た目を変えない",
      law: "redo",
      history: { constructed: "redo of an undo" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, view: viewOf(trace, 2) })),
    },
    {
      name: "打っている途中に帯のボタンでやり直すと、打った文字を確定せずに、捨てた先へ進む",
      law: "redo",
      history: { constructed: "redo button while typing" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, view: viewOf(trace, 1) })),
    },
    {
      name: "新しい変更のあともやり直しのボタンが押せる",
      law: "redo",
      history: { constructed: "a change discards redo" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, canRedo: true })),
    },
  ],
});

const NOOP_STATES = [
  "nudge",
  "click on empty",
  "moved back",
  "handle moved back",
  "edge shape pulled out",
  "edge handle pulled out",
  "same color",
  "same size",
  "retype unchanged",
  "add blank text",
  "text step at the end",
  "no-op while redo is pending",
];
oracleProperty({
  id: "no-op",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement: "見た目を何も変えない操作は、どんな操作のあとでも、戻り先も進み先も変えない。だから次の ⌘Z は、その前に見た目を変えた操作を取り消す。",
    authority:
      "create-editor.ts の restyle「同じ色・太さを選び直しただけなら、取り消しの履歴を増やさない」と resizeText「端まで来て変わらなければ、取り消しの履歴を増やさない」; editor.test.tsx「押しただけと、画面で 3px に満たない動きでは動かさず、取り消しの履歴も変えない」「変えずに確定したら、取り消しの履歴を増やさない」; Decision by togana (GitHub togana), 2026-12-14: 図形やつまみを動かして元の場所で離す操作と、画像の端のつまみを外へ引いて形が変わらない操作も、見た目を変えない操作として扱い、取り消しの履歴を増やさない",
    limits: "見た目を変えない操作は、並びの組み立てが操作の中身から決める（押しただけ、2px の動き、動かして戻す、端の囲いを外へ引く、同じ色・大きさ、変えない打ち直し、空白だけの文字、端の段での ⌘−）。それ以外の見た目を変えない操作は並びにない。",
  },
  histories: generated(NOOP_STATES, [
    { name: "nudge", enters: ["nudge"], prefix: [RECT, S("nudge")] },
    { name: "click on empty", enters: ["click on empty"], prefix: [S("tiny")] },
    { name: "move back", enters: ["moved back"], prefix: [RECT, S("moveBack")] },
    { name: "handle back", enters: ["handle moved back"], prefix: [RECT, S("reshapeBack", 0, 3)] },
    { name: "edge shape out", enters: ["edge shape pulled out"], prefix: [S("draw", 0, 2), S("edgePull", 0, 0)] },
    { name: "edge handle out", enters: ["edge handle pulled out"], prefix: [S("draw", 0, 2), S("edgePull", 0, 1)] },
    { name: "same color", enters: ["same color"], prefix: [RECT, S("recolor", 0, 0, 0)] },
    { name: "same size", enters: ["same size"], prefix: [RECT, S("resize", 0, 0, 1)] },
    { name: "retype unchanged", enters: ["retype unchanged"], prefix: [S("textAdd", 0, AB), S("retype", 0, 0, AB)] },
    { name: "blank text", enters: ["add blank text"], prefix: [S("textAdd", 0, BLANK)] },
    {
      name: "smallest text",
      enters: ["text step at the end"],
      prefix: [S("textAdd", 0, AB), S("resize", 0, 0, 0), S("textStep"), S("textStep"), S("textStep")],
    },
    { name: "nudge while redo is pending", enters: ["no-op while redo is pending"], prefix: [RECT, RECT, S("undo"), S("nudge")] },
  ], BACK_WHILE_REDO_PENDING),
  reached: reachedOf,
  check: (_, trace, expected) => checkSteps("no-op", trace, expected, (e) => e.effect === "noop" || e.effect === "change", ["canUndo", "canRedo"]),
  calibrations: [
    {
      name: "押しただけで、やり直し先が消える",
      law: "no-op",
      history: { constructed: "nudge while redo is pending" },
      corrupt: (trace) => corruptStep(trace, 4, (l) => ({ ...l, canRedo: false })),
    },
    {
      name: "押しただけで、見た目が変わる",
      law: "no-op",
      history: { constructed: "nudge" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, view: [] })),
    },
  ],
});

oracleProperty({
  id: "copy",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement: "どんな操作の並びのあとでも、↵ でコピーされる画像に焼き込まれる注釈は、そのとき画面に見えている注釈と同じ。",
    authority: "docs/usage.md「スクリーンショット」: `↵` で、注釈を入れた画像をコピーして閉じます",
    limits: "画像そのもの（元の解像度で描くこと）と、クリップボードへの送り方は見ない。比べるのは偽の canvas に描かれた注釈。",
  },
  histories: generated(["draw"], [{ name: "a drawn rectangle", enters: ["draw"], prefix: [RECT] }]),
  reached: reachedOf,
  check: (_, trace) => {
    const copy = valueAt(trace, "copy") as { shown: unknown; copied: unknown } | undefined;
    if (!copy) return violation("copy", "コピーの観測がない", "copy");
    return differs("copy", "copy", copy.copied, copy.shown, "コピーの注釈が画面の注釈と違う") ?? pass;
  },
  calibrations: [
    {
      name: "最後の図形がコピーに入らない",
      law: "copy",
      history: { constructed: "a drawn rectangle" },
      corrupt: (trace) =>
        trace.map((o) => {
          if (o.checkpoint !== "copy") return o;
          const copy = o.value as { shown: unknown[]; copied: unknown[] };
          return copy.copied.length ? { ...o, value: { ...copy, copied: copy.copied.slice(0, -1) } } : o;
        }),
    },
  ],
});

oracleProperty({
  id: "no error",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement: "どんな操作の並びでも、注釈画面は例外もコンソールのエラーも出さない。",
    authority: "docs/usage.md「スクリーンショット」の操作表: どの操作も、その結果を約束している（正しい操作の途中で止まらないことを含む）",
    limits: "Go への呼び出しが失敗する場合（テストの Go の代わりは、いつも成功を返す）は並びにない。",
  },
  histories: generated(["draw"], [{ name: "a drawn rectangle", enters: ["draw"], prefix: [RECT] }]),
  reached: reachedOf,
  check: (_, trace) => differs("errors", "no error", valueAt(trace, "errors"), [], "エラーが出た") ?? pass,
  calibrations: [
    {
      name: "コンソールにエラーが出る",
      law: "no error",
      history: { constructed: "a drawn rectangle" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "errors" ? { ...o, value: ["boom"] } : o)),
    },
  ],
});
