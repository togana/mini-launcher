/*
この oracle は、ランチャーとクリップボード履歴の一覧の約束を受け持つ。Go の返事がいつ、どの順に届いても、↵ は打った文字の結果に、
⌃X は選んだ行に効き、選んだ行は勝手に変わらない。受け持つコードは create-launcher.ts#createLauncher。
キーと知らせは、画面（create-panel.ts）を通して送る。

```ts
a ↵（a の結果が来る前に）              // → a の結果の先頭を実行する。前の一覧の行は実行しない
a ↵ b（a の結果が来る前に）            // → 打ち直したので、何も実行しない
履歴が増えた知らせ ↓（検索し直す間に）   // → 結果が来ても、↓ で選んだ行のまま
⌃X ⌃X（消し終わる前に）                // → 消すのは 1 行だけ。次は隣の行を選ぶ
知らせの前に頼んだプレビュー             // → 知らせのあとに届いても、覚えておいて出したりしない
```

なぜ ↵ は「検索の返事が来たら、選んでいる行を実行する」では足りないのか。返事が来るまで、一覧には前の文字の結果が残っている。
待っていた検索がほかの検索に追い越されると、残っている行は、打った文字とは関係のないものになる。

- 打った文字の行（typed row）: Go に実行と削除を頼むもの
- 選んだ行（kept row）: 一覧と選んでいる行、失敗の理由
- 新しいプレビュー（fresh preview）

モデルは、出ている一覧がどのビューの、どの文字の結果か（shownFor）を持ち、いまの文字と同じかどうかだけで決める。
*/
import fc from "fast-check";
import { vi } from "vitest";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import type { Item, PreviewContent } from "../../api/wails";
import { openScreen } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

type View = "launcher" | "clipboard";
// n は、いくつか待っている返事や行のうちの、どれか（数で割った余りで選ぶ）。
type Op =
  | { t: "down" | "up" | "enter" | "remove" | "tab" | "esc" }
  | { t: "type"; text: string }
  | { t: "show"; view: View }
  | { t: "add" | "touch" }
  | { t: "drop"; n: number }
  | { t: "found" | "unfound" | "removed" | "unremoved" | "previewed"; n: number };
type History = { view: View; entries: number; ops: Op[] };
const plain = (t: "down" | "up" | "enter" | "remove" | "tab" | "esc" | "add" | "touch"): fc.Arbitrary<Op> => fc.record({ t: fc.constant(t) });
const numbered = (t: "drop" | "found" | "unfound" | "removed" | "unremoved" | "previewed"): fc.Arbitrary<Op> => fc.record({ t: fc.constant(t), n: fc.nat(3) });
const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: numbered("found") },
  { weight: 4, arbitrary: plain("down") },
  { weight: 3, arbitrary: plain("enter") },
  { weight: 3, arbitrary: plain("remove") },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("type" as const), text: fc.constantFrom("", "a", "b") }) },
  { weight: 3, arbitrary: numbered("previewed") },
  { weight: 2, arbitrary: numbered("removed") },
  ...[plain("up"), plain("tab"), plain("esc"), plain("add"), plain("touch"), numbered("drop"), numbered("unfound"), numbered("unremoved")].map((arbitrary) => ({ weight: 1, arbitrary })),
  { weight: 2, arbitrary: fc.record({ t: fc.constant("show" as const), view: fc.constantFrom<View>("launcher", "clipboard") }) },
);
const MAX_OPS = 14;
const historyArb: fc.Arbitrary<History> = fc.record({
  view: fc.oneof({ weight: 1, arbitrary: fc.constant<View>("launcher") }, { weight: 3, arbitrary: fc.constant<View>("clipboard") }),
  entries: fc.integer({ min: 0, max: 5 }),
  ops: fc.array(opArb, { minLength: 1, maxLength: MAX_OPS }),
});

// ── Go が持っているもの（モデルとドライバーの両方が使う） ──────────────

type Entry = { id: string; version: number };
const LAUNCHER_ROWS: Record<string, string[]> = { "": ["l1"], a: ["a1", "a2", "a3"], b: ["b1"] };
const numberOf = (id: string) => Number(id.slice(1));
const newData = (count: number) => ({ entries: Array.from({ length: count }, (_, i): Entry => ({ id: `c${i + 1}`, version: 0 })), next: count + 1 });
type Data = ReturnType<typeof newData>;
const search = (data: Data, view: View, text: string) =>
  view === "launcher" ? LAUNCHER_ROWS[text] : data.entries.map((e) => e.id).filter((id) => !text || (text === "a" ? numberOf(id) % 2 === 1 : numberOf(id) > 2));
const previewOf = (data: Data, id: string) => {
  const entry = data.entries.find((e) => e.id === id);
  return entry ? `${id} の中身 ${entry.version}` : null;
};
// 実行に失敗する行。
const breaks = (id: string) => numberOf(id) % 3 === 2;
const change = (data: Data, op: Op) => {
  if (op.t === "add") data.entries.unshift({ id: `c${data.next++}`, version: 0 });
  else if (op.t === "touch") for (const e of data.entries) e.version++;
  else if (op.t === "drop" && data.entries.length) data.entries.splice(op.n % data.entries.length, 1);
};
const FAILED = "できませんでした";

// ── モデル ───────────────────────────────────────────────

type Seen = { open: boolean; view: View; typed: string; rows: string[]; selected: string | null; flash: string; preview: string };
type Call = ["Run" | "Remove", string];
const STATES = [
  "enter before the result", "enter, then typed on", "enter, then the list changed", "enter on the shown row during a refresh", "moved during a refresh",
  "removed twice", "moved while removing", "removed row's neighbour", "removal ends in another view", "run failed", "remove failed", "old result dropped", "old preview after a change",
  "refused after leaving", "removed again after a refusal", "reopened", "still there while removing",
  "removal ends the reason", "removal leaves a later reason",
] as const;

function simulate(h: History) {
  const states = new Set<string>();
  const data = newData(h.entries);
  const calls: Call[] = [];
  let open = true;
  let view = h.view;
  let typed = "";
  let rows = search(data, view, "");
  let selected = 0;
  // 出ている一覧が、どの文字の結果か。開いた・切り替えたばかりで、まだ結果が来ていなければ null。
  let shownFor: string | null = "";
  let flash = "";
  // 何回目の失敗の理由か。文が同じでも、⌃X を押したときに出ていたものかどうかを見分ける。
  let reason = 0;
  // 結果を待っている ↵。
  let entered = false;
  // 開くか切り替えるたびに進む。消し終わったときに、まだ同じ所にいるかを見る。
  let visit = 0;
  type Search = { typed: string; rows: string[]; at?: string };
  let searches: Search[] = [];
  let latest: Search | null = null;
  const removing: { id: string; visit: number; view: View; reason: number }[] = [];
  const gone = new Set<string>();
  const refused = new Set<string>();
  type Asked = { id: string; content: string | null; memory: Map<string, string> };
  const asked: Asked[] = [];
  let wanted: Asked | null = null;
  let memory = new Map<string, string>();
  let preview = "";
  // はじめに出ている行の中身は、もう届いている。
  if (view === "clipboard" && rows.length) memory.set(rows[0], (preview = previewOf(data, rows[0])!));

  const show = () => {
    const id = rows[selected];
    wanted = null;
    if (id === undefined || view === "launcher") {
      preview = "";
      return;
    }
    const known = memory.get(id);
    preview = known ?? id;
    if (known === undefined) asked.push((wanted = { id, content: previewOf(data, id), memory }));
  };
  const find = (at?: string) => {
    if (!open) return;
    searches.push((latest = { typed, rows: search(data, view, typed), at }));
  };
  const clear = () => {
    latest = null;
    entered = false;
    shownFor = null;
    rows = [];
    selected = 0;
    flash = "";
    visit++;
    show();
  };
  const run = () => {
    const id = rows[selected];
    if (id === undefined) return;
    calls.push(["Run", id]);
    const before = typed;
    clear();
    if (!breaks(id)) {
      open = false;
      typed = "";
      return;
    }
    // 失敗したら、打った文字と選んでいた行を戻す。
    states.add("run failed");
    typed = before;
    find(id);
    flash = FAILED;
    reason++;
  };
  // 打った文字を替えた。
  const retype = (text: string) => {
    if (text === typed) return;
    if (entered) states.add("enter, then typed on");
    typed = text;
    entered = false;
    flash = "";
    find();
  };
  // 開いたときと、ビューを切り替えたとき。
  const start = (next: View) => {
    view = next;
    typed = "";
    entered = false;
    shownFor = null;
    flash = "";
    visit++;
    find();
  };
  const arrive = (n: number, ok: boolean) => {
    if (!searches.length) return;
    const [result] = searches.splice(n % searches.length, 1);
    if (result !== latest) {
      states.add("old result dropped");
      return;
    }
    const before = rows;
    const id = result.at ?? (shownFor === result.typed ? before[selected] : undefined);
    rows = ok ? result.rows : [];
    let next = rows.indexOf(id!);
    if (next === 0 && gone.has(id!)) states.add("still there while removing");
    if (next < 0 && id !== undefined && gone.has(id)) {
      const at = before.indexOf(id);
      const near = [...before.slice(at + 1), ...before.slice(0, Math.max(at, 0)).reverse()].find((r) => rows.includes(r));
      if (near) states.add("removed row's neighbour");
      next = rows.indexOf(near!);
    }
    selected = Math.max(next, 0);
    shownFor = result.typed;
    latest = null;
    show();
    if (entered) {
      entered = false;
      run();
    }
  };

  const shown = h.ops.map((op): Seen => {
    if (op.t === "add" || op.t === "touch" || op.t === "drop") {
      if (entered && view === "clipboard") states.add("enter, then the list changed");
      if (asked.length) states.add("old preview after a change");
      change(data, op);
      memory = new Map();
      if (view === "clipboard") find();
    } else if (op.t === "found" || op.t === "unfound") arrive(op.n, op.t === "found");
    else if (op.t === "previewed") {
      const [answer] = asked.splice(asked.length ? op.n % asked.length : 0, 1);
      if (answer?.content != null) {
        answer.memory.set(answer.id, answer.content);
        if (answer === wanted) preview = answer.content;
      }
    } else if (op.t === "removed" || op.t === "unremoved") {
      const [answer] = removing.splice(removing.length ? op.n % removing.length : 0, 1);
      if (answer) {
        const at = data.entries.findIndex((e) => e.id === answer.id);
        const ok = op.t === "removed" && at >= 0;
        if (ok) {
          data.entries.splice(at, 1);
          if (flash) states.add(answer.reason === reason ? "removal ends the reason" : "removal leaves a later reason");
          if (answer.reason === reason) flash = "";
        } else {
          gone.delete(answer.id);
          refused.add(answer.id);
        }
        if (rows[selected] !== answer.id) states.add("moved while removing");
        find();
        if (answer.view !== view) states.add("removal ends in another view");
        if (!ok && answer.visit !== visit) states.add("refused after leaving");
        if (!ok && answer.visit === visit) {
          states.add("remove failed");
          flash = FAILED;
          reason++;
        }
      }
    } else if (op.t === "show") {
      if (memory.size) states.add("reopened");
      open = true;
      memory = new Map();
      start(op.view);
    } else if (!open) {
      // 隠れているあいだは、キーは届かない。
    } else if (op.t === "tab") start(view === "launcher" ? "clipboard" : "launcher");
    else if (op.t === "type") retype(op.text);
    else if (op.t === "esc") {
      if (typed) retype("");
      else {
        clear();
        open = false;
      }
    } else if (op.t === "up" || op.t === "down") {
      if (latest && shownFor === latest.typed) states.add("moved during a refresh");
      selected = Math.max(0, Math.min(rows.length - 1, selected + (op.t === "up" ? -1 : 1)));
      flash = "";
      show();
    } else if (op.t === "enter") {
      if (shownFor === typed) {
        if (latest && rows.length) states.add("enter on the shown row during a refresh");
        run();
      } else {
        states.add("enter before the result");
        entered = true;
      }
    } else if (op.t === "remove" && view === "clipboard" && shownFor !== null && rows[selected] !== undefined) {
      const id = rows[selected];
      if (gone.has(id)) states.add("removed twice");
      else {
        if (refused.has(id)) states.add("removed again after a refusal");
        gone.add(id);
        calls.push(["Remove", id]);
        removing.push({ id, visit, view, reason });
      }
    }
    return { open, view, typed, rows: [...rows], selected: rows[selected] ?? null, flash, preview: view === "clipboard" ? preview : "" };
  });
  return { calls, shown, states: [...states] };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;

async function driver(h: History, observe: Observe) {
  vi.useFakeTimers();
  const data = newData(h.entries);
  const item = (view: View) => (id: string): Item => ({ plugin: view === "launcher" ? "calc" : "clipboard", id, title: id });
  type Held<T> = { answer: () => T | Promise<T>; resolve: (value: T | Promise<T>) => void };
  const searches: Held<Item[]>[] = [];
  const previews: Held<PreviewContent>[] = [];
  const removals: Held<void>[] = [];
  const fail = () => Promise.reject(new Error(FAILED));
  const hold = <T,>(queue: Held<T>[], answer: () => T | Promise<T>) => new Promise<T>((resolve) => queue.push({ answer, resolve }));
  // n 番目の返事を返す。
  const give = <T,>(queue: Held<T>[], n: number, ok = true) => {
    const [held] = queue.splice(queue.length ? n % queue.length : 0, 1);
    held?.resolve(ok ? held.answer() : fail());
  };
  let holding = false;
  Object.assign(backend.handlers, {
    // 結果は、頼まれたときのもの。
    Search: (view: View, text: string) => {
      const rows = search(data, view, text).map(item(view));
      return holding ? hold(searches, () => rows) : rows;
    },
    Preview: (_plugin: string, id: string) => {
      const content = previewOf(data, id);
      const answer = () => (content === null ? fail() : { text: content });
      return holding ? hold(previews, answer) : answer();
    },
    Remove: (_plugin: string, id: string) =>
      hold(removals, () => {
        const at = data.entries.findIndex((e) => e.id === id);
        if (at < 0) return fail();
        data.entries.splice(at, 1);
      }),
    Run: (_plugin: string, id: string) => (breaks(id) ? fail() : undefined),
  });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const screen = await openScreen(backend, h.view);
  const isOpen = () => !backend.argsOf("Hide").some(([token]) => token === screen.token());
  try {
    holding = true;
    backend.forget();
    for (const [i, op] of h.ops.entries()) {
      if (op.t === "add" || op.t === "touch" || op.t === "drop") {
        change(data, op);
        backend.emit("changed", "clipboard");
      } else if (op.t === "found" || op.t === "unfound") give(searches, op.n, op.t === "found");
      else if (op.t === "previewed") give(previews, op.n);
      else if (op.t === "removed" || op.t === "unremoved") give(removals, op.n, op.t === "removed");
      else if (op.t === "show") screen.show(op.view);
      else if (!isOpen()) {
        // 隠れているあいだは、キーは届かない。
      } else if (op.t === "type") {
        if (screen.input().value !== op.text) screen.type(op.text);
      } else if (op.t === "remove") screen.key("x", { ctrlKey: true });
      else screen.key({ down: "ArrowDown", up: "ArrowUp", enter: "Enter", tab: "Tab", esc: "Escape" }[op.t]);
      // 閉じるときの、描き終わりを待つ時間（長くて 120 ミリ秒）まで進める。
      await vi.advanceTimersByTimeAsync(150);
      const view = screen.mode() as View;
      const flash = screen.hints();
      observe(`op ${i + 1}`, {
        open: isOpen(),
        view,
        typed: screen.input().value,
        rows: screen.titles(),
        selected: screen.titles()[screen.selected()] ?? null,
        flash: flash.includes("esc") ? "" : flash,
        preview: view === "clipboard" ? screen.text("#preview-body") : "",
      });
    }
    observe("calls", backend.calls.filter((c) => c.method === "Run" || c.method === "Remove").map((c) => [c.method, c.args[1]]));
  } finally {
    errors.mockRestore();
    screen.dispose();
    vi.useRealTimers();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, alter: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: alter(o.value) } : o));
const constructed = (name: string, enters: string[], view: View, entries: number, prefix: Op[]) => ({
  name,
  enters,
  build: (g: History): History => ({ view, entries, ops: [...prefix, ...g.ops].slice(0, MAX_OPS) }),
});
const key = (t: "down" | "up" | "enter" | "remove" | "tab" | "esc" | "add" | "touch"): Op => ({ t });
const reply = (t: "drop" | "found" | "unfound" | "removed" | "unremoved" | "previewed", n = 0): Op => ({ t, n });
const type = (text: string): Op => ({ t: "type", text });
const LIST = [
  constructed("typed on after enter", ["enter before the result", "enter, then typed on", "old result dropped"], "launcher", 3, [type("a"), key("enter"), type("b"), reply("found"), reply("found")]),
  constructed("switched after enter", ["enter before the result", "old result dropped"], "launcher", 3, [type("a"), key("enter"), key("tab"), reply("found"), reply("found")]),
  constructed("enter, then a new copy", ["enter, then the list changed"], "clipboard", 4, [type("b"), key("enter"), key("add"), reply("found"), reply("found")]),
  constructed("enter during a refresh", ["enter on the shown row during a refresh"], "clipboard", 4, [key("down"), key("down"), reply("drop", 2), key("enter"), reply("found")]),
  constructed("moved during a refresh", ["moved during a refresh"], "clipboard", 4, [key("add"), key("down"), key("down"), reply("found")]),
  constructed("a middle row removed twice", ["removed twice", "removed row's neighbour"], "clipboard", 5, [key("down"), key("down"), key("remove"), key("remove"), reply("removed"), reply("found")]),
  constructed("the last row removed", ["removed row's neighbour"], "clipboard", 3, [key("down"), key("down"), key("remove"), reply("removed"), reply("found")]),
  constructed("moved while removing", ["moved while removing"], "clipboard", 5, [key("remove"), key("down"), key("down"), reply("removed"), reply("found")]),
  constructed("switched while removing", ["removal ends in another view"], "clipboard", 4, [key("remove"), key("tab"), type("a"), reply("found", 1), key("down"), reply("removed"), reply("found")]),
  constructed("a removal refused", ["remove failed"], "clipboard", 4, [key("down"), key("remove"), reply("unremoved"), reply("found")]),
  constructed("refused, then removed again", ["removed again after a refusal", "removal ends the reason"], "clipboard", 4, [key("down"), key("remove"), reply("unremoved"), reply("found"), key("remove"), reply("removed"), reply("found")]),
  constructed("run refused, then removed", ["run failed", "removal ends the reason"], "clipboard", 4, [key("down"), key("enter"), reply("found"), key("remove"), reply("removed"), reply("found")]),
  constructed("a later removal refused first", ["removal leaves a later reason"], "clipboard", 4, [key("remove"), key("down"), key("remove"), reply("unremoved", 1), reply("removed"), reply("found")]),
  constructed("refused after leaving", ["refused after leaving"], "clipboard", 4, [key("remove"), { t: "show", view: "clipboard" }, reply("unremoved"), reply("found")]),
  constructed("the list arrives before the removal", ["still there while removing"], "clipboard", 4, [key("remove"), key("touch"), reply("found")]),
  constructed("reopened", ["reopened"], "clipboard", 3, [{ t: "show", view: "clipboard" }, reply("found")]),
  constructed("a run refused", ["run failed"], "launcher", 0, [type("a"), reply("found"), key("down"), key("enter"), reply("found")]),
  constructed("an old preview", ["old preview after a change"], "clipboard", 3, [key("down"), key("touch"), reply("found"), reply("previewed", 1), reply("previewed"), key("up"), key("down")]),
  constructed("changed in another view", ["old preview after a change"], "clipboard", 3, [key("down"), key("tab"), key("touch"), key("tab"), reply("found", 1), reply("previewed")]),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];
const AUTHORITY =
  "app.test.tsx「↵ は、進行中の検索の結果を待ってから実行する」「あとから届いた古い検索の返事は出さない」「出しているビューなら、選んでいる行を保ったまま検索し直し、プレビューも取り直す」「選んでいた行がなくなったら、先頭を選ぶ」「⌃X で選んでいる行を消し、隣の行を選ぶ」「最後の行を消したら、その前の行を選ぶ」「行を残し、選んでいた行のまま、理由を出す」「失敗したら隠さず、打った文字と選んでいた行を戻して、理由を出す。行を動かすと理由は消える」「一度出した行のプレビューは取り直さない。開き直したら取り直す」「行を移ったあとに届いた前の行の返事は出さない」";
const LIMITS =
  "キーと Go からの知らせだけを見る（マウスは見ない）。検索の結果は、頼まれたときのものとする。実行はすぐに終わる。設定画面へ移ること、3 秒で理由が消えること、画像のプレビュー、入力の変換中は扱わない。";
const shared = {
  resolve: (h: History) => h,
  model: simulate,
  driver,
  timeout: 300_000,
  reached: (h: History) => new Set(simulate(h).states),
};
const histories = () => ({ arbitrary: historyArb, states, measured: STATES.filter((s) => !states.includes(s)), runs: 30, fixedSeeds: [1], bases: 1, constructed: LIST, fixed: [] });

oracleProperty({
  ...shared,
  id: "typed row",
  owns: ["src/features/launcher/create-launcher.ts#createLauncher"],
  law: {
    statement:
      "↵ が実行するのは、いま打ってある文字の結果のうち、選んでいる行だけ。その結果がもう出ていれば、すぐに、見えている行を実行する。まだなら、結果が届いたときにその先頭を実行する（途中で一覧が変わって検索し直しても、届くまで待つ）。待つあいだに、文字を替えるか、ビューを替えるか、閉じるか、開き直したら、実行しない。⌃X が消すのは、見えている一覧で選んでいる行だけ。消し終わる前にもう一度押しても、次の行は消さない。",
    authority: AUTHORITY,
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) => differs("calls", "typed row", valueAt(trace, "calls"), expected.calls, "打った文字の結果でも、見えて選んでいた行でもないものを、実行したか消した") ?? pass,
  calibrations: [
    { name: "追い越された検索のあとで、前の一覧の行を実行する", law: "typed row", history: { constructed: "typed on after enter" }, corrupt: corrupt("calls", (v) => [["Run", "l1"], ...v]) },
    { name: "⌃X を 2 回押すと、次の行も消える", law: "typed row", history: { constructed: "a middle row removed twice" }, corrupt: corrupt("calls", (v) => [v[0], ["Remove", "c4"], ...v.slice(1)]) },
  ],
});

oracleProperty({
  ...shared,
  id: "kept row",
  owns: ["src/features/launcher/create-launcher.ts#createLauncher"],
  law: {
    statement:
      "一覧に出るのは、いちばんあとに頼んだ検索の結果だけ。文字かビューを替えたか、開いたあとの結果では、先頭を選ぶ。同じ文字のまま検索し直したときは、結果が届いたときに選んでいる行のまま。その行がなくなっていれば先頭を、⌃X で消した行なら、下の、なければ上の、いちばん近い残っている行を選ぶ。実行に失敗すると、打った文字と選んでいた行が戻る。実行か削除に失敗した理由は、行を動かすか、文字かビューを替えるか、閉じるか、理由が出ているときに押した ⌃X で消し終わるまで出ている。先に押した ⌃X があとから消し終わっても、理由は残る。",
    authority: `${AUTHORITY}; 保守する人の決定（2026-12-23）「次の ⌃X で消せたら、前の失敗の文も消す」`,
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    const part = (v: unknown) => ({ ...(v as Seen), preview: "" });
    for (const [i, want] of expected.shown.entries()) {
      const verdict = differs(`op ${i + 1}`, "kept row", part(valueAt(trace, `op ${i + 1}`)), part(want), "一覧か、選んでいる行が、変わってはいけないときに変わった");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "検索し直すと、頼んだときの行に戻る", law: "kept row", history: { constructed: "moved during a refresh" }, corrupt: corrupt("op 4", (v) => ({ ...v, selected: "c1" })) },
    { name: "真ん中の行を消すと、先頭に飛ぶ", law: "kept row", history: { constructed: "a middle row removed twice" }, corrupt: corrupt("op 6", (v) => ({ ...v, selected: "c1" })) },
    { name: "次の ⌃X で消せても、前の失敗の理由が残る", law: "kept row", history: { constructed: "refused, then removed again" }, corrupt: corrupt("op 6", (v) => ({ ...v, flash: FAILED })) },
    { name: "先に押した ⌃X が消し終わると、あとの失敗の理由が消える", law: "kept row", history: { constructed: "a later removal refused first" }, corrupt: corrupt("op 5", (v) => ({ ...v, flash: "" })) },
  ],
});

oracleProperty({
  ...shared,
  id: "fresh preview",
  owns: ["src/features/launcher/create-launcher.ts#createLauncher"],
  law: {
    statement:
      "履歴のプレビューに出るのは、選んでいる行の中身か、届くまではその題だけ。履歴が変わったと知らされる前に頼んだ中身は、そのあとに届いても、覚えておいて出すことはない（ほかのビューを出しているあいだの知らせでも同じ）。",
    authority: `${AUTHORITY}; create-panel.ts の説明「同じ行でも中身（コピー元のアプリなど）が変わっていることがあるので、プレビューは取り直す」`,
    limits: `${LIMITS} 頼んで届くまでのあいだに知らせが来たときは、検索し直した結果が届くまで、前の中身が出ることがある。`,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    for (const [i, want] of expected.shown.entries()) {
      const verdict = differs(`op ${i + 1}`, "fresh preview", (valueAt(trace, `op ${i + 1}`) as Seen).preview, want.preview, "選んでいる行の、いまの中身ではない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "知らせの前の中身を、覚えていて出す", law: "fresh preview", history: { constructed: "an old preview" }, corrupt: corrupt("op 7", (v) => ({ ...v, preview: "c2 の中身 0" })) },
  ],
});
