/*
この oracle は、注釈の画面の入力欄に文字を貼り付けたときの約束を受け持つ。1万文字に収まるなら全部入り、超えるなら何も
入らずに理由が出る。受け持つコードは src/features/editor/create-editor.ts#createEditor と editor.tsx#Editor。

```ts
「ab」と打って、9,998 文字を貼り付ける   // → 全部入る（ちょうど1万文字）
「ab」と打って、9,999 文字を貼り付ける   // → 何も入らず「ab」のまま。帯に理由が出る
全部を選んで、1万文字を貼り付ける        // → 選んでいた文字と入れ替わる
絵文字を1万個貼り付ける                // → 全部入る（1個を1文字と数える）
1万文字を超えて手で打つ                // → そのまま打てる
断られた直後に esc を2回              // → 1回目で打つのをやめ、2回目でコピーして閉じる
```

「ab」が選ばれているところに 9,999 文字を貼り付けたら、入るか。入る。数えるのは貼り付ける文字ではなく、貼り付けたあとに
入力欄に残る文字なので、消える「ab」は数えない。選んでいなければ、同じ 9,999 文字が入らない。

長い文字を入れてしまうと、入力欄の幅を合わせるために全部の行を測ることになり、画面が何秒も止まる。だから入れる前に断る。
途中で切って入れると、切れたことに気づかずにコピーしてしまうので、入れるときは全部、断るときは何も入れない。

- 貼り付けの上限（paste limit）: どんな文字を、打っている途中のどこに貼り付けても、貼り付けたあとが1万文字以下ならそのまま入り、
  超えるなら何も入らず、打っていた文字は残り、帯に理由が出る。手で打つ文字は止めない。

- 断ったあとの esc（esc after a refusal）: 貼り付けを断った理由が帯に出ていても、途中のものがなければ、esc はいつもどおりコピーして
  閉じる。コピーせずに閉じるのは、コピーに失敗した理由が出ているときだけ（docs/usage.md）。取り違えると、注釈した画像が
  クリップボードに入らないまま消える。

モデルが持つのは、入力欄の文字だけ。並びの組み立てが、いまの文字と選んでいる範囲から、上限のまわり（2文字手前から2文字
先まで）に来る長さの貼り付けを作る。ドライバーはブラウザの代わりに、入れる前の beforeinput を送り、止められなければ
選んでいる範囲と入れ替えて input を送る。チェックは操作ごとに、入力欄の文字・帯の理由・打ち続けられるかを比べ、
最後に ↵ で置いてから打ち直して、置いた文字を読み、esc で打つのをやめて、もう一度 esc で閉じる。途中で画面が例外を出したら、それも違反とする。

ドラッグして入れる文字は受け持たない（貼り付けではない）。ブラウザが beforeinput で知らせる文字と、実際に入れる文字が
同じことは、ここでは確かめられない。理由が消える時機は editor-images.oracle.test.tsx が受け持つので、断る前と断った直後だけを見る。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, type Observation, type Verdict } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { openEditor } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

const LIMIT = 10_000;
// 貼り付ける文字は、これを繰り返したもの。絵文字は、JavaScript の長さでは 2 になる。
const UNITS = ["a", "あい\n", "🎉", "ログ 12\n\n"];
// near なら、入れたあとの長さが上限から n - 2 文字ずれる長さ（0〜4 → -2〜+2）。そうでなければ n + 1 文字。
// 貼り付けは、いまの文字の from/4 から to/4 までを選んで行う。手で打つのは、いつも末尾。
type Op = { t: "paste" | "type"; unit: number; near: boolean; n: number; from: number; to: number };
type History = { zoom: number; retype: boolean; ops: Op[] };
const MAX_OPS = 5;
const opArb: fc.Arbitrary<Op> = fc.record({
  t: fc.constantFrom("paste" as const, "paste" as const, "paste" as const, "type" as const),
  unit: fc.nat(UNITS.length - 1),
  near: fc.boolean(),
  n: fc.nat(4),
  from: fc.nat(4),
  to: fc.nat(4),
});
const historyArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(1, 0.5),
  retype: fc.boolean(),
  ops: fc.array(opArb, { minLength: 1, maxLength: MAX_OPS }),
});

// ── モデル ───────────────────────────────────────────────

const OLD = "ab";
// 最後の貼り付けが断られ、理由が出たまま esc を押す。
const REFUSED_LAST = "refused, then esc";
const STATES = ["fits", "exactly full", "one over", "selection makes room", "typed past the limit", "emoji", "retype", "kept after refusal"] as const;

// 文字は、絵文字も1文字と数える。
type Step = { t: Op["t"]; data: string; from: number; to: number; text: string; refused: boolean };
type Plan = { history: History; steps: Step[]; states: string[] };

function resolve(history: History): Plan {
  let text = history.retype ? [...OLD] : [];
  const states: string[] = history.retype ? ["retype"] : [];
  const steps = history.ops.map(({ t, unit, near, n, from, to }): Step => {
    const at = (quarter: number) => Math.floor((text.length * quarter) / 4);
    const [lo, hi] = t === "type" ? [text.length, text.length] : [at(Math.min(from, to)), at(Math.max(from, to))];
    const rest = text.length - (hi - lo);
    const length = near ? Math.max(1, LIMIT + n - 2 - rest) : n + 1;
    const letters = [...UNITS[unit]];
    const data = Array.from({ length }, (_, i) => letters[i % letters.length]);
    // 法則: 貼り付けたあとの長さだけで、全部入るか、何も入らないかが決まる。手で打つ文字は、いつも入る。
    const refused = t === "paste" && rest + length > LIMIT;
    if (t === "type" && rest + length > LIMIT) states.push("typed past the limit");
    if (t === "paste") {
      if (!refused) states.push("fits");
      if (rest + length === LIMIT) states.push("exactly full");
      if (rest + length === LIMIT + 1) states.push("one over");
      if (!refused && text.length + length > LIMIT) states.push("selection makes room");
      if (!refused && unit === 2 && length > LIMIT / 2) states.push("emoji");
      if (refused && text.length) states.push("kept after refusal");
    }
    if (!refused) text = [...text.slice(0, lo), ...data, ...text.slice(hi)];
    return { t, data: data.join(""), from: lo, to: hi, text: text.join(""), refused };
  });
  if (steps[steps.length - 1].refused) states.push(REFUSED_LAST);
  return { history, steps, states };
}

// ドライバーが見るものと同じ形の答え。reason は、断る前なら空、断った直後なら理由。それ以外は決めない（null）。
type Seen = { text: string; reason: "none" | "limit" | null; typing: boolean; focused: boolean };
function model({ steps }: Plan): { steps: Seen[]; placed: string } {
  const firstRefusal = steps.findIndex((s) => s.refused);
  return {
    steps: steps.map((s, i) => ({ text: s.text, reason: s.refused ? "limit" : firstRefusal === -1 || i < firstRefusal ? "none" : null, typing: true, focused: true })),
    placed: steps[steps.length - 1].text.replace(/\s+$/, ""),
  };
}

// ── ドライバー ─────────────────────────────────────────────

let token = 700_000;
async function driver({ history, steps }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  const postsFrom = backend.posts.length;
  const closed = () => backend.argsOf("EditorClose").filter(([t]) => t === token).length;
  const screen = await openEditor(backend, shot);
  try {
    screen.display.zoom = history.zoom;
    const at: [number, number] = [200 * history.zoom, 300 * history.zoom];
    const enter = () => {
      screen.key("Enter", { code: "Enter" });
      flush();
    };
    screen.key("t", { code: "KeyT" });
    flush();
    screen.press(...at);
    screen.release(...at);
    flush();
    if (history.retype) {
      screen.write(OLD);
      flush();
      enter();
      screen.dblclick(at[0] + 2, at[1]);
      flush();
    }
    const idle = screen.hints();
    const input = screen.input();
    for (const [i, step] of steps.entries()) {
      // 選ぶ範囲は、ブラウザと同じく UTF-16 の位置で渡す。
      const letters = [...input.value];
      const start = letters.slice(0, step.from).join("").length;
      const end = letters.slice(0, step.to).join("").length;
      input.setSelectionRange(start, end);
      const init = { bubbles: true, data: step.data, inputType: step.t === "paste" ? "insertFromPaste" : "insertText" };
      if (input.dispatchEvent(new InputEvent("beforeinput", { ...init, cancelable: true }))) {
        input.value = input.value.slice(0, start) + step.data + input.value.slice(end);
        input.dispatchEvent(new InputEvent("input", init));
      }
      flush();
      const hints = screen.hints();
      observe(`step ${i + 1}`, {
        text: input.value,
        reason: hints === idle ? "none" : hints.includes("1万文字") ? "limit" : hints,
        typing: input.style.left !== "",
        focused: document.activeElement === input,
      });
    }
    // 置いてから打ち直すと、置いた文字がそのまま入力欄に戻る。
    enter();
    screen.dblclick(at[0] + 2, at[1]);
    flush();
    observe("placed", { text: input.style.left === "" ? "" : input.value });
    const escape = () => {
      screen.key("Escape", { code: "Escape" });
      flush();
    };
    if (input.style.left !== "") escape();
    observe("stopped", { typing: input.style.left !== "", sent: backend.posts.length - postsFrom, closed: closed() });
    escape();
    await vi.waitFor(() => {
      if (!closed()) throw new Error("まだ閉じていない");
    }, { timeout: 2000, interval: 2 }).catch(() => {});
    observe("closed", { sent: backend.posts.length - postsFrom, closed: closed() });
    observe("error", "");
  } catch (reason) {
    observe("error", String(reason));
  } finally {
    screen.dispose();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value as Record<string, unknown> | undefined;
const corrupt = (checkpoint: string, change: object) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: { ...(o.value as object), ...change } } : o));
const paste = (unit: number, near: boolean, n: number, from = 4, to = 4): Op => ({ t: "paste", unit, near, n, from, to });
const typed = (unit: number, near: boolean, n: number): Op => ({ t: "type", unit, near, n, from: 4, to: 4 });
const starting = (name: string, enters: string[], retype: boolean, prefix: Op[]) => ({
  name,
  enters,
  build: (g: History): History => ({ ...g, retype, ops: [...prefix, ...g.ops].slice(0, MAX_OPS) }),
});
const LAW = "paste limit";

const COMMON = { resolve, model, driver, timeout: 300_000, reached: (plan: Plan) => new Set(plan.states) };
// 例外は、どの法則でも違反とする。
const failed = (law: string, trace: ReadonlyArray<Observation>) => differs("error", law, trace.find((o) => o.checkpoint === "error")?.value, "", "貼り付けか打つ途中で、画面が落ちた");

oracleProperty({
  ...COMMON,
  id: LAW,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな文字を、打っている途中（新しく打つときも打ち直すときも）のどこに貼り付けても、選んでいた文字と入れ替えたあとが1万文字以下ならそのまま入り、超えるなら何も入らず、打っていた文字は残り、帯に理由が出る。どちらでも打ち続けられ、↵ で見えていた文字が置かれる。手で打つ文字は、1万文字を超えても入る。文字は、絵文字も1文字と数える。",
    authority:
      "togana（GitHub togana）の判断、2026-12-23:「どんな文字を貼り付けても、貼り付けたあとが1万文字以下ならそのまま入る。超えるなら何も入らず、打っていた文字は残り、帯に理由が出る」、手で打つ文字は制限しない",
    limits: "ドラッグして入れる文字は受け持たない。ブラウザが beforeinput で知らせる文字が、実際に入れる文字と同じことは見ない。いくつもの絵文字をつないで1つに見せるもの（家族の絵文字など）は、つないだ数だけ数える。理由が消える時機は見ない。",
  },
  histories: {
    arbitrary: historyArb,
    states: [...STATES],
    measured: [REFUSED_LAST],
    runs: 20,
    fixedSeeds: [1],
    bases: 1,
    constructed: [
      starting("exactly full", ["fits", "exactly full"], false, [typed(0, false, 1), paste(1, true, 2)]),
      starting("one over", ["one over", "kept after refusal"], false, [typed(0, false, 1), paste(0, true, 3)]),
      starting("a full selection", ["retype", "selection makes room"], true, [paste(3, true, 2, 0, 4)]),
      starting("a part replaced", ["selection makes room"], false, [paste(1, true, 2), paste(0, true, 2, 1, 3)]),
      starting("emoji", ["emoji", "exactly full"], false, [paste(2, true, 2)]),
      starting("typed past the limit", ["typed past the limit", "kept after refusal"], false, [typed(0, true, 4), paste(0, false, 0)]),
    ],
  },
  check: (_, trace, expected): Verdict => {
    const crash = failed(LAW, trace);
    if (crash) return crash;
    for (const [i, want] of expected.steps.entries()) {
      const at = `step ${i + 1}`;
      const got = valueAt(trace, at);
      const verdict = differs(at, LAW, want.reason === null ? { ...got, reason: null } : got, want, "貼り付けたあとの入力欄か、帯の理由が違う");
      if (verdict) return verdict;
    }
    return differs("placed", LAW, valueAt(trace, "placed"), { text: expected.placed }, "置かれた文字が、入力欄に見えていたとおりでない") ?? pass;
  },
  calibrations: [
    {
      name: "貼り付けると、画面が落ちる",
      law: LAW,
      history: { constructed: "one over" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "error" ? { ...o, value: "TypeError" } : o)),
    },
    { name: "超える貼り付けが、途中で切れて入る", law: LAW, history: { constructed: "one over" }, corrupt: corrupt("step 2", { text: "a".repeat(LIMIT) }) },
    { name: "断ったのに、理由が出ない", law: LAW, history: { constructed: "one over" }, corrupt: corrupt("step 2", { reason: "none" }) },
    { name: "断ると、打っていた文字も消える", law: LAW, history: { constructed: "one over" }, corrupt: corrupt("step 2", { text: "" }) },
    { name: "ちょうど1万文字なのに断る", law: LAW, history: { constructed: "exactly full" }, corrupt: corrupt("step 2", { text: "aa", reason: "limit" }) },
    { name: "絵文字を2文字と数えて断る", law: LAW, history: { constructed: "emoji" }, corrupt: corrupt("step 1", { text: "", reason: "limit" }) },
    { name: "手で打つ文字も止める", law: LAW, history: { constructed: "typed past the limit" }, corrupt: corrupt("step 1", { text: "", reason: "limit" }) },
  ],
});

const ESC = "esc after a refusal";
oracleProperty({
  ...COMMON,
  id: ESC,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな文字を貼り付けたあとでも、断った理由が帯に出ていても、打っている途中の esc は打つのをやめるだけで、途中のものがなければ、次の esc は注釈を入れた画像を1回だけ送ってから、1回だけ閉じる。",
    authority: "docs/usage.md「コピーして閉じる ↵ か ⌘C か esc」「コピーに失敗して理由が出ている間は、コピーせずに閉じます」; editor.oracle.test.tsx の閉じ方の法則「どれもないときだけ、コピーして閉じる」",
    limits: "送る画像の中身は、editor-output.oracle.test.tsx が受け持つ。コピーに失敗したときは、editor-images.oracle.test.tsx が受け持つ。",
  },
  histories: {
    arbitrary: historyArb,
    states: [REFUSED_LAST],
    measured: [...STATES],
    runs: 20,
    fixedSeeds: [1],
    bases: 1,
    constructed: [
      { name: "refused into an empty text", enters: [REFUSED_LAST], build: (g: History): History => ({ ...g, retype: false, ops: [paste(0, true, 3)] }) },
      { name: "refused over a typed text", enters: [REFUSED_LAST], build: (g: History): History => ({ ...g, retype: true, ops: [paste(0, true, 3)] }) },
    ],
  },
  check: (_, trace): Verdict =>
    failed(ESC, trace) ??
    differs("stopped", ESC, valueAt(trace, "stopped"), { typing: false, sent: 0, closed: 0 }, "打つのをやめるだけのはずの esc で、送るか閉じた") ??
    differs("closed", ESC, valueAt(trace, "closed"), { sent: 1, closed: 1 }, "esc で、コピーして閉じていない") ??
    pass,
  calibrations: [
    { name: "断った理由が出ていると、コピーせずに閉じる", law: ESC, history: { constructed: "refused into an empty text" }, corrupt: corrupt("closed", { sent: 0 }) },
    { name: "打つのをやめる esc で、閉じてしまう", law: ESC, history: { constructed: "refused over a typed text" }, corrupt: corrupt("stopped", { closed: 1 }) },
  ],
});
