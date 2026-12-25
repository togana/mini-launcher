/*
この oracle は、設定画面のキーとマウスの約束を受け持つ。どちらも、押したときに画面に見えていた行・値・警告に効く。
Go の返事が遅れているあいだに何をしても、閉じて開き直しても、変わらない。受け持つコードは create-settings.ts#createSettings。

```ts
→ → ↓（1 つ目の → の返事が来る前に）   // → 2 つとも、→ を押した行の値を変える。↓ の先の行は変えない
← ↓（← の返事が来る前に）              // → 「履歴が消えます」と返ってきても、もう確かめない
← ← ↵（200 件の警告しか見えていない）   // → 50 件への変更を、確かめ済みとして送らない
⌘V esc ↵（⌘V の返事が来る前に）        // → 次の記録は、前の記録の返事では終わらない
⌫ esc、開き直す（⌫ の返事が来る前に）   // → 断られても、開き直した画面には理由を出さない
← のあと、履歴が増える                  // → 警告を esc でやめたら、増えたあとの件数が出ている
```

なぜ「履歴が消える変更」の警告は、見てから ↵ を押したものだけに効かないといけないのか。↵ のあとでは、消えた履歴は戻らない。
Go への頼みは 1 つずつ順に送り、前の返事を待つ。そのあいだにも画面のキーは効くので、押したときと送るときとで、選んでいる行や
出ている警告が違うことがある。

- 押したときの行（pressed row）: Go に何を頼むか
- 見えているもの（shown state）: 行、値、警告、キー案内
- 落ち着いたあと（settled state）: 履歴の件数と、グローバルショートカットを止めているか

モデルは、押したキーとクリックを「どの行の、どの警告への操作か」にして順に並べ、Go の返事のたびに 1 つずつ進める。
*/
import fc from "fast-check";
import { vi } from "vitest";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import type { OptionResult, SettingsView } from "../../api/wails";
import { SETTINGS } from "../../test/backend";
import { openScreen } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

const KEYS = ["up", "down", "left", "right", "enter", "backspace", "escape", "chord"] as const;
type Key = (typeof KEYS)[number];
// answer は、待たせている Go の返事を 1 つ返す。fail は、断られるか、保存できない。
// news は、履歴が 1 件増えた知らせ。reopen は、閉じて、すぐに開き直す。away は、閉じているあいだに返事が 1 つ来てから、開き直す。
// click は、行の番号と、行のどこを押すか（less は ‹、more は ›、confirm は「消して変更」）。hover は、マウスをその行へ動かす。
const PARTS = ["row", "less", "more", "confirm"] as const;
type Part = (typeof PARTS)[number];
type Mouse = `click ${number} ${Part}` | `hover ${number}`;
type Op = Key | "answer" | "fail" | "news" | "reopen" | "away" | Mouse;
const CLICKS = [0, 1, 2, 3].flatMap((row) => PARTS.filter((part) => row > 1 || part === "row").map((part): Op => `click ${row} ${part}`));
const HOVERS = [0, 1, 2, 3].map((row): Op => `hover ${row}`);
// start は、はじめに選んでおく行。count と days は、はじめの値の番号。empty は、行が 1 つもない設定。
type History = { start: number; count: number; days: number; empty: boolean; ops: Op[] };
const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom<Op>("left", "right", "up", "down") },
  { weight: 4, arbitrary: fc.constantFrom<Op>("enter", "backspace", "escape", "chord") },
  { weight: 3, arbitrary: fc.constant<Op>("answer") },
  { weight: 1, arbitrary: fc.constant<Op>("fail") },
  { weight: 3, arbitrary: fc.constantFrom<Op>(...CLICKS) },
  { weight: 1, arbitrary: fc.constantFrom<Op>(...HOVERS) },
  { weight: 2, arbitrary: fc.constantFrom<Op>("news", "reopen", "away") },
);
const MAX_OPS = 12;
const historyArb: fc.Arbitrary<History> = fc.record({
  start: fc.nat(3),
  count: fc.nat(2),
  days: fc.nat(2),
  ops: fc.array(opArb, { minLength: 1, maxLength: MAX_OPS }),
  empty: fc.oneof({ weight: 29, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
});

// ── モデル ───────────────────────────────────────────────

const COUNTS = [50, 200, 500];
const DAYS = [7, 30, 90];
const COUNT_NOTE = "これより古い履歴は消えます。";
const DAYS_NOTE = "この日数を過ぎた履歴は消えます。";
const SHORTCUT_NOTE =
  "ほかのアプリや macOS が使っているキーと重なると、うまく動かないことがあります。\n" +
  "既定の ⌃Space は macOS の入力ソースの切り替えと、⌘Space は Spotlight と重なります。\n" +
  "使うときは、先にシステム設定でそちらのショートカットをオフにしてください。";
const RECORDING_NOTE = "割り当てたいキーを押してください。⌘ ⌃ ⌥ のいずれかと、英数字・Space・F1〜F20 を組み合わせます。";
const REFUSED = "保存できませんでした。";
// 値を減らすと履歴が消えるので、Go は確かめるまで変えない。
const warningOf = (row: Row, value: number) => `${row.label}を ${value} に減らすと、履歴が消えます。`;

type Row = { id: string; label: string; choices?: number[]; default: number | string; unit?: string; note: string };
const ROWS: Row[] = [
  { id: "launcher", label: "ランチャーを開く", default: "⌥Space", note: SHORTCUT_NOTE },
  { id: "clipboard", label: "クリップボード履歴", default: "⌃⌥H", note: SHORTCUT_NOTE },
  { id: "maxEntries", label: "残す件数", choices: COUNTS, default: 200, unit: " 件", note: COUNT_NOTE },
  { id: "keepDays", label: "残す日数", choices: DAYS, default: 30, unit: " 日", note: DAYS_NOTE },
];
// 記録中に押したキーを、Go に渡すときの名前。
const RECORDED: Partial<Record<Key, string>> = {
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", enter: "Enter", backspace: "Backspace", chord: "Cmd+V",
};
const CHORD_KEYS = "⌘V";

type Warning = { row: number; value: number };
type Take = { row: number };
// 押したキーが頼んだこと。row は押したときに選んでいた行、warning は押したときに見えていた警告、take は押したときの記録。
type Intent =
  | { t: "step"; row: number; by: 1 | -1 }
  | { t: "confirm"; warning: Warning }
  | { t: "reset"; row: number }
  | { t: "record"; take: Take; keys: string }
  | { t: "news" }
  | { t: "read" };
type Asked = { method: "SetOption" | "SetShortcut" | "ResetShortcut"; args: unknown[] };
type Shown = { row: number; rows: string[]; note: string; hints: string };
// Go の返事を待っているあいだは、まだ決まらないので null。警告を見せているあいだは読み直さないので、件数は null。
// reads は、知らせか esc で、設定を読み直した回数。Go の返事を待っているあいだに起きたものは、あとに回るので null。
type Settled = { summary: string | null; suspended: boolean; reads: number | null } | null;
type Expected = { calls: Asked[]; shown: Shown[]; settled: Settled[] };
const summaryOf = (count: number) => `クリップボード履歴 ${count} 件`;
const STATES = [
  "moved before the answer", "warning arrives after moving", "enter before the next warning", "confirmed", "next recording gets an old answer",
  "failed after moving", "reset before the answer", "stepped twice", "recorded", "recording refused", "warning put away", "failed past a warning",
  "reopened before the answer", "refused after reopening", "answered while closed", "closed with a change behind a reread", "closed while recording",
  "news during a warning", "news while recording",
  "clicked away from a recording", "clicked the confirm button", "pointer left a warning", "first pointer move", "first pointer move after reopening",
  "reset refused", "stepped back to the kept value", "changed after a refusal", "no rows",
] as const;

function simulate(h: History): Expected & { states: string[] } {
  const states = new Set<string>();
  const values: (number | string)[] = [ROWS[0].default, "⌃⌥C", COUNTS[h.count], DAYS[h.days]];
  let row = h.start;
  let warning: Warning | null = null;
  let notice = "";
  let take: Take | null = null;
  const waiting: Intent[] = [];
  // old は、頼んだあとに閉じたもの。返事が来るまで、開き直した画面には何も出ない。
  let asked: { intent: Intent; row: number; value: number | string; sure: boolean; old: boolean } | null = null;
  let news = 0;
  let armed = false;
  // 閉じる前も数えて、マウスが動いたことがあるか。
  let moved = false;
  let reads = 0;
  // 警告を見せているあいだに届いて、待たせている知らせがあるか。
  let missed = false;
  const read = () => {
    reads++;
    missed = false;
  };
  const dismiss = () => {
    if (warning && missed) waiting.push({ t: "read" });
    warning = null;
  };
  const calls: Asked[] = [];

  const ask = (intent: Intent, at: number, value: number | string, sure: boolean, method: Asked["method"], args: unknown[]) => {
    asked = { intent, row: at, value, sure, old: false };
    calls.push({ method, args });
  };
  const choose = (intent: Intent, at: number, value: number, sure: boolean) => {
    if (notice) states.add("changed after a refusal");
    notice = "";
    if (value === values[at]) {
      if (warning) states.add("stepped back to the kept value");
      dismiss();
    }
    else ask(intent, at, value, sure, "SetOption", ["clipboard", ROWS[at].id, value, sure]);
  };
  // 前の返事が済んだものから、順に Go に頼む。
  const run = (intent: Intent) => {
    if (intent.t === "read") read();
    else if (intent.t !== "news") send(intent);
    else if (warning) missed = true;
    else read();
  };
  const send = (intent: Exclude<Intent, { t: "news" | "read" }>) => {
    if (intent.t === "step") {
      const { choices } = ROWS[intent.row];
      const from = warning?.row === intent.row ? warning.value : (values[intent.row] as number);
      const next = choices?.[choices.indexOf(from) + intent.by];
      if (next !== undefined) choose(intent, intent.row, next, false);
    } else if (intent.t === "confirm") {
      if (warning === intent.warning) choose(intent, intent.warning.row, intent.warning.value, true);
      else states.add("enter before the next warning");
    } else if (intent.t === "reset") {
      const { choices, default: to, id } = ROWS[intent.row];
      if (values[intent.row] === to) return;
      if (choices) choose(intent, intent.row, to as number, false);
      else {
        warning = null;
        ask(intent, intent.row, to, false, "ResetShortcut", [id]);
      }
    } else if (take === intent.take) ask(intent, intent.take.row, intent.keys === "Cmd+V" ? CHORD_KEYS : intent.keys, false, "SetShortcut", [ROWS[intent.take.row].id, intent.keys]);
  };
  const pump = () => {
    while (!asked && waiting.length) run(waiting.shift()!);
  };
  const answer = (ok: boolean) => {
    if (!asked) return;
    const { intent, row: at, value, sure, old } = asked;
    asked = null;
    if (old) {
      // 前の回の返事。Go が変えた値だけが残る。
      if (!ok) states.add("refused after reopening");
      else if (sure || !ROWS[at].choices || value > values[at]) values[at] = value;
      return;
    }
    if (at !== row) states.add(ok ? "moved before the answer" : "failed after moving");
    if (intent.t === "record") {
      if (ok) values[at] = value;
      if (take === intent.take) {
        states.add(ok ? "recorded" : "recording refused");
        if (ok) {
          take = null;
          waiting.push({ t: "read" });
        }
        notice = ok ? "" : REFUSED;
      } else if (take) states.add("next recording gets an old answer");
    } else if (!ok) {
      if (warning) states.add("failed past a warning");
      if (intent.t === "reset" && !ROWS[at].choices) states.add("reset refused");
      else warning = null;
      notice = REFUSED;
      read();
    } else if (!sure && ROWS[at].choices && value < values[at]) {
      // ほかの行へ移っていたら、確かめない。
      if (at === row) warning = { row: at, value: value as number };
      else states.add("warning arrives after moving");
    } else {
      if (sure) states.add("confirmed");
      values[at] = value;
      warning = null;
      if (intent.t === "reset") notice = "";
      read();
    }
  };
  const select = (next: number) => {
    if (next === row) return;
    row = next;
    dismiss();
    notice = "";
  };
  const record = () => {
    take = { row };
    notice = "";
  };
  // 閉じたら、まだ頼んでいないことは、もう頼まない。
  const close = () => {
    if (asked) asked.old = true;
    if (take) states.add("closed while recording");
    // 読み直しの後ろで待っている変更は、送ってしまいやすい。読み直しが先に動くと、閉じて空にした行がまたそろうため。
    const reread = waiting.findIndex((intent) => intent.t === "read" || intent.t === "news");
    if (reread >= 0 && waiting.slice(reread).some((intent) => intent.t === "step" || intent.t === "reset")) states.add("closed with a change behind a reread");
    waiting.length = 0;
    row = 0;
    warning = take = null;
    notice = "";
    armed = false;
    missed = false;
  };
  const step = (by: 1 | -1) => {
    if (asked && ROWS[row].choices) states.add("stepped twice");
    waiting.push({ t: "step", row, by });
  };
  const mouse = (op: Mouse) => {
    const [kind, at, part] = op.split(" ") as ["click" | "hover", string, Part];
    const to = Number(at);
    if (kind === "hover") {
      // 開いて最初の 1 回は、動いたとみなさない。
      if (!armed) states.add(moved ? "first pointer move after reopening" : "first pointer move");
      else if (!take) {
        if (warning && to !== row) states.add("pointer left a warning");
        select(to);
      }
      armed = moved = true;
      return;
    }
    const { choices } = ROWS[to];
    const by = part === "less" ? -1 : 1;
    if (part === "confirm" && warning?.row !== to) return; // ボタンが出ていない
    if ((part === "less" || part === "more") && choices![choices!.indexOf(warning?.row === to ? warning.value : (values[to] as number)) + by] === undefined) return; // 押せない
    if (take) {
      take = null;
      notice = "";
      waiting.push({ t: "read" });
      if (to !== row) states.add("clicked away from a recording");
      select(to);
      return;
    }
    select(to);
    if (part === "confirm") {
      states.add("clicked the confirm button");
      waiting.push({ t: "confirm", warning: warning! });
    } else if (part !== "row") step(by);
    else if (!choices) record();
  };
  const press = (key: Key) => {
    if (take) {
      if (key === "escape") {
        take = null;
        notice = "";
        waiting.push({ t: "read" });
      } else waiting.push({ t: "record", take, keys: RECORDED[key]! });
      return;
    }
    if (key === "up" || key === "down") {
      select(Math.max(0, Math.min(ROWS.length - 1, row + (key === "up" ? -1 : 1))));
    } else if (key === "left" || key === "right") {
      step(key === "left" ? -1 : 1);
    } else if (key === "enter") {
      if (warning) waiting.push({ t: "confirm", warning });
      else if (!ROWS[row].choices) record();
    } else if (key === "backspace") {
      if (asked) states.add("reset before the answer");
      waiting.push({ t: "reset", row });
    } else if (key === "escape") {
      if (warning) states.add("warning put away");
      dismiss();
    }
    // 記録していないときの ⌘V は、何にも使わない。
  };
  const look = (): Shown => {
    if (h.empty || asked?.old) return { row: -1, rows: [], note: "", hints: "esc閉じる" };
    const { choices, note, default: to } = ROWS[row];
    const hints = take
      ? "esc取り消し"
      : warning
        ? "↵消して変更esc取り消し"
        : `${choices ? "← →変更" : "↵キーを変更"}${values[row] === to ? "" : "⌫既定に戻す"}⇥ランチャーesc閉じる`;
    return {
      row,
      rows: ROWS.map((r, i) => {
        if (take?.row === i) return `${r.label}キーを押してください`;
        const unsure = warning?.row === i;
        return `${r.label}${unsure ? warning!.value : values[i]}${r.unit ?? ""}${unsure ? "消して変更" : ""}`;
      }),
      note: take ? (notice ? `${notice}\n別のキーを押すか、esc で取り消してください。` : RECORDING_NOTE) : warning ? warningOf(ROWS[warning.row], warning.value) : notice || note,
      hints,
    };
  };

  const settled: Settled[] = [];
  const shown = opsOf(h).map((op) => {
    const counted = !asked && (op === "news" || op === "escape");
    reads = 0;
    if (op === "answer" || op === "fail") answer(op === "answer");
    else if (op === "reopen") {
      if (asked) states.add("reopened before the answer");
      close();
    } else if (op === "away") {
      if (asked) states.add("answered while closed");
      close();
      answer(true);
    } else if (op === "news") {
      news++;
      if (warning) states.add("news during a warning");
      if (take) states.add("news while recording");
      if (!asked?.old) waiting.push({ t: "news" });
    } else if (h.empty) states.add("no rows");
    else if (!asked?.old) {
      if (isMouse(op)) mouse(op);
      else press(op);
    }
    pump();
    settled.push(asked ? null : { summary: warning ? null : summaryOf(news), suspended: take !== null, reads: counted ? reads : null });
    return look();
  });
  return { calls, shown, settled, states: [...states] };
}
// 最後に、待たせている返事をすべて返す。1 つの操作が Go に頼むのは、多くても 1 回。
const isMouse = (op: Op): op is Mouse => op.includes(" ");
const opsOf = (h: History): Op[] => [...h.ops, ...h.ops.map((): Op => "answer")];

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
const INIT: Record<Key, [string, KeyboardEventInit]> = {
  up: ["ArrowUp", { code: "ArrowUp" }],
  down: ["ArrowDown", { code: "ArrowDown" }],
  left: ["ArrowLeft", { code: "ArrowLeft" }],
  right: ["ArrowRight", { code: "ArrowRight" }],
  enter: ["Enter", { code: "Enter" }],
  backspace: ["Backspace", { code: "Backspace" }],
  escape: ["Escape", { code: "Escape" }],
  chord: ["v", { code: "KeyV", metaKey: true }],
};

async function driver(h: History, observe: Observe) {
  vi.useFakeTimers();
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await operate(h, observe);
    observe("errors", errors.mock.calls.map((args) => args.map(String).join(" ")));
  } catch (reason) {
    // 画面が落ちたことも、起きたこととして残す。
    observe("errors", [String(reason)]);
  } finally {
    errors.mockRestore();
    vi.useRealTimers();
  }
}

async function operate(h: History, observe: Observe) {
  const choice = (row: Row, value: number): SettingsView["options"][number] => ({
    plugin: "clipboard", id: row.id, label: row.label, value, default: row.default as number, note: row.note,
    choices: row.choices!.map((v) => ({ value: v, label: `${v}${row.unit}` })),
  });
  // Go の代わり。設定を持ち、変更の返事は、返せと言われるまで待たせる。
  const state: SettingsView = { ...structuredClone(SETTINGS), summary: summaryOf(0), options: [choice(ROWS[2], COUNTS[h.count]), choice(ROWS[3], DAYS[h.days])] };
  if (h.empty) state.shortcuts = state.options = [];
  const held: ((ok: boolean) => void)[] = [];
  const hold = <T,>(answer: () => T) =>
    new Promise<T>((resolve, reject) => held.push((ok) => (ok ? resolve(answer()) : reject(new Error(REFUSED)))));
  const shortcut = (id: string) => state.shortcuts.find((s) => s.id === id)!;
  Object.assign(backend.handlers, {
    Settings: () => structuredClone(state),
    SetOption: (_plugin: string, id: string, value: number, confirmed: boolean) =>
      hold((): OptionResult => {
        const option = state.options.find((o) => o.id === id)!;
        if (value < option.value && !confirmed) return { applied: false, warning: warningOf(ROWS.find((r) => r.id === id)!, value) };
        option.value = value;
        return { applied: true, warning: "" };
      }),
    SetShortcut: (id: string, accelerator: string) =>
      hold(() => void Object.assign(shortcut(id), { accelerator, keys: accelerator === "Cmd+V" ? ["⌘", "V"] : [accelerator], isDefault: false })),
    ResetShortcut: (id: string) => hold(() => void Object.assign(shortcut(id), { keys: [ROWS.find((r) => r.id === id)!.default], isDefault: true })),
  });
  // 開くまで待たない。開かなければ、何も見えていないことを法則が見る。
  const screen = await openScreen(backend, "settings", () => true);
  const press = async (key: Key) => {
    const [name, init] = INIT[key];
    screen.key(name, init);
    await screen.idle();
  };
  // 出ていないものや、押せないボタンは、押しても何も起きない。
  const mouse = (op: Mouse, i: number) => {
    const [kind, at, part] = op.split(" ");
    const row = screen.settingRows()[Number(at)];
    if (!row) return;
    if (kind === "hover") return screen.move(row, 10, 100 + i);
    const target = { row, less: row.querySelector("[data-step='-1']"), more: row.querySelector("[data-step='1']"), confirm: row.querySelector("[data-confirm]") }[part as Part];
    if (target && !(target as HTMLButtonElement).disabled) screen.click(target);
  };
  let news = 0;
  try {
    for (let i = 0; i < h.start; i++) await press("down");
    backend.forget();
    const readings = () => backend.argsOf("Settings").length;
    for (const [i, op] of opsOf(h).entries()) {
      const counted = !held.length && (op === "news" || op === "escape");
      const before = readings();
      if (op === "answer" || op === "fail") {
        held.shift()?.(op === "answer");
      } else if (op === "news") {
        state.summary = summaryOf(++news);
        backend.emit("changed", "clipboard");
      } else if (op === "reopen") screen.show("settings");
      else if (op === "away") {
        backend.emit("close", undefined);
        await screen.idle();
        held.shift()?.(true);
        await screen.idle();
        screen.show("settings");
      } else if (isMouse(op)) mouse(op, i);
      else if (op !== "escape" || !screen.hints().includes("閉じる")) await press(op); // 取り消すものがない esc は画面を閉じるので、押さない。
      await screen.idle();
      observe(`op ${i + 1}`, {
        row: screen.settingRows().findIndex((r) => r.getAttribute("aria-selected") === "true"),
        rows: screen.settingRows().map((r) => r.textContent),
        note: screen.note(),
        hints: screen.hints(),
      });
      const stops = backend.calls.filter((c) => /^(Suspend|Resume)Shortcuts$/.test(c.method));
      observe(`settled ${i + 1}`, held.length ? null : { summary: screen.hints().includes("消して変更") ? null : screen.text("#usage-amount"), suspended: stops.at(-1)?.method === "SuspendShortcuts", reads: counted ? readings() - before : null });
    }
    observe("calls", backend.calls.filter((c) => /^(SetOption|SetShortcut|ResetShortcut)$/.test(c.method)).map(({ method, args }) => ({ method, args })));
  } finally {
    screen.dispose();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: change(o.value) } : o));
const constructed = (name: string, enters: string[], from: Omit<History, "ops" | "empty"> & { empty?: true }, prefix: Op[]) => ({
  name,
  enters,
  build: (g: History): History => ({ empty: false, ...from, ops: [...prefix, ...g.ops].slice(0, MAX_OPS) }),
});
const LIST = [
  constructed("two steps, then the next row", ["stepped twice", "moved before the answer"], { start: 2, count: 0, days: 0 }, ["right", "right", "down", "answer", "answer"]),
  constructed("a warning for a row left behind", ["warning arrives after moving"], { start: 2, count: 1, days: 1 }, ["left", "down", "answer", "enter", "answer"]),
  constructed("enter on the last warning", ["enter before the next warning"], { start: 2, count: 2, days: 1 }, ["left", "answer", "left", "enter", "answer", "answer"]),
  constructed("a confirmed change", ["confirmed"], { start: 3, count: 1, days: 1 }, ["left", "answer", "enter", "answer"]),
  constructed("a second recording", ["next recording gets an old answer"], { start: 0, count: 1, days: 1 }, ["enter", "chord", "escape", "enter", "answer"]),
  constructed("a second recording, refused", ["next recording gets an old answer"], { start: 1, count: 1, days: 1 }, ["enter", "chord", "escape", "enter", "fail"]),
  constructed("a reset, then the next row", ["reset before the answer"], { start: 2, count: 0, days: 0 }, ["right", "backspace", "up", "answer", "answer"]),
  constructed("a failure after moving", ["failed after moving"], { start: 2, count: 0, days: 0 }, ["right", "up", "fail"]),
  constructed("a warning put away", ["warning put away"], { start: 2, count: 1, days: 1 }, ["left", "answer", "escape", "enter"]),
  constructed("a failure past a warning", ["failed past a warning"], { start: 2, count: 2, days: 1 }, ["left", "answer", "left", "fail"]),
  constructed("a refusal after reopening", ["reopened before the answer", "refused after reopening"], { start: 1, count: 1, days: 1 }, ["backspace", "reopen", "fail"]),
  constructed("accepted after reopening", ["reopened before the answer"], { start: 2, count: 0, days: 1 }, ["right", "right", "reopen", "answer", "down"]),
  constructed("reopened after leaving a recording", ["closed with a change behind a reread"], { start: 0, count: 0, days: 0 }, ["enter", "left", "click 3 more", "right", "reopen", "answer"]),
  constructed("reopened after news", ["closed with a change behind a reread"], { start: 2, count: 1, days: 1 }, ["left", "hover 3", "up", "chord", "click 3 less", "news", "right", "news", "up", "reopen", "fail"]),
  constructed("reopened after leaving a warning", ["closed with a change behind a reread"], { start: 2, count: 2, days: 0 }, ["left", "answer", "news", "left", "up", "click 3 row", "backspace", "reopen", "answer"]),
  constructed("answered while closed", ["closed with a change behind a reread", "answered while closed"], { start: 2, count: 0, days: 1 }, ["right", "news", "right", "away"]),
  constructed("reopened while recording", ["closed while recording"], { start: 0, count: 1, days: 1 }, ["enter", "chord", "reopen", "answer"]),
  constructed("the pointer after reopening", ["first pointer move after reopening"], { start: 0, count: 1, days: 1 }, ["hover 1", "reopen", "hover 3"]),
  constructed("a change after a refusal", ["changed after a refusal"], { start: 2, count: 0, days: 1 }, ["right", "fail", "right", "answer"]),
  constructed("no rows", ["no rows"], { start: 0, count: 0, days: 0, empty: true }, ["enter", "left", "backspace", "down", "news"]),
  constructed("news during a warning", ["news during a warning", "warning put away"], { start: 2, count: 1, days: 1 }, ["left", "answer", "news", "escape"]),
  constructed("news, then a step back", ["news during a warning", "stepped back to the kept value"], { start: 2, count: 1, days: 1 }, ["left", "answer", "news", "right"]),
  constructed("a warning put away without news", ["warning put away"], { start: 2, count: 1, days: 1 }, ["left", "answer", "escape", "news"]),
  constructed("a reset refused", ["reset refused"], { start: 1, count: 1, days: 1 }, ["backspace", "fail"]),
  constructed("news while recording", ["news while recording"], { start: 0, count: 1, days: 1 }, ["enter", "news", "escape"]),
  constructed("a click away from a recording", ["clicked away from a recording", "next recording gets an old answer"], { start: 0, count: 1, days: 1 }, ["enter", "chord", "click 1 row", "click 1 row", "answer"]),
  constructed("the confirm button", ["clicked the confirm button", "confirmed"], { start: 0, count: 2, days: 1 }, ["click 2 less", "answer", "click 2 confirm", "answer"]),
  constructed("the pointer leaves a warning", ["first pointer move", "pointer left a warning"], { start: 2, count: 1, days: 1 }, ["hover 0", "left", "answer", "hover 3", "enter"]),
  constructed("recorded after a refusal", ["recording refused", "recorded"], { start: 0, count: 1, days: 1 }, ["enter", "chord", "fail", "chord", "answer"]),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];
const AUTHORITY =
  "settings.test.tsx「ほかの行へ移ると取り消す」「確かめが要る値は保存せず、変更後の値と警告と「消して変更」を出す」「↵ で確かめ済みとして保存する」「⌫ で既定の値に戻す」「Go に断られたら理由を出して、記録を続ける」「esc は記録だけを取り消す」「保存に失敗したら理由を出し、値は Go の持つものに戻す」「記録中にほかの行を押すと、記録をやめてその行を選ぶ」「記録中はマウスを動かしても行を移らない」「記録中に画面が閉じたら、グローバルショートカットを戻す」「設定画面を出している間は、どのビューの知らせでも読み直す」「確かめを待つ間は、Go から変更の知らせが来ても読み直さない」; plugin.go の SetOption の confirmed（確かめるまで変えない）";
const LIMITS =
  "返事を待たせるのは変更だけで、読み直しはすぐに返る。前の返事を待つあいだに閉じたら、まだ Go に送っていない変更は送らない。押しているあいだの修飾キーの表示は見ない。Go に送ったあとで esc を押しても、送ったショートカットは取り消せない。";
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
  id: "pressed row",
  owns: ["src/features/settings/create-settings.ts#createSettings"],
  law: {
    statement:
      "設定画面で押したどのキーもクリックも、Go への頼みは、押したときに選んでいたか、クリックした行についてだけ。前の返事を待つあいだに行を移っても、移った先の行は変えない。「消して変更」の ↵ とボタンは、押したときに見えていた警告の変更にだけ効き、その警告がもう出ていなければ何も頼まない。記録したキーは、そのとき記録していた行にだけ、記録が続いていれば割り当てる。頼みは押した順に、1 つずつ送る。",
    authority: AUTHORITY,
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) =>
    differs("errors", "pressed row", valueAt(trace, "errors"), [], "操作の途中で、画面の処理が落ちた") ??
    differs("calls", "pressed row", valueAt(trace, "calls"), expected.calls, "押したときに見えていたものと、違うことを Go に頼んだ") ??
    pass,
  calibrations: [
    { name: "移った先の行を変える", law: "pressed row", history: { constructed: "two steps, then the next row" }, corrupt: corrupt("calls", (v) => v.map((c: Asked, i: number) => (i === 1 ? { ...c, args: ["clipboard", "keepDays", 30, false] } : c))) },
    { name: "見ていない警告を、確かめ済みにする", law: "pressed row", history: { constructed: "enter on the last warning" }, corrupt: corrupt("calls", (v) => [...v, { method: "SetOption", args: ["clipboard", "maxEntries", 50, true] }]) },
  ],
});

oracleProperty({
  ...shared,
  id: "shown state",
  owns: ["src/features/settings/create-settings.ts#createSettings"],
  law: {
    statement:
      "設定画面は、いつも、選んでいる行と、Go が持っている値を出す。確かめを待つ値と警告が出るのは、返事が来たときにその行を選んでいるあいだだけで、ほかの行へ移るか esc で消える。閉じて開き直したら、前の回に頼んだことの警告も、断られた理由も出さない。記録は、その記録で押したキーを Go が受けたときと esc でだけ終わり、前の記録への返事では、終わりも、断られた理由を出しもしない。変更に失敗した理由は、ほかの行へ移っていても出す。",
    authority: AUTHORITY,
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    for (const [i, want] of expected.shown.entries()) {
      const verdict = differs(`op ${i + 1}`, "shown state", valueAt(trace, `op ${i + 1}`), want, "見えているものが、選んでいる行と Go の値のとおりでない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "移った先で、前の行の警告が出る", law: "shown state", history: { constructed: "a warning for a row left behind" }, corrupt: corrupt("op 3", (v) => ({ ...v, note: warningOf(ROWS[2], 50) })) },
    { name: "前の記録の返事で、次の記録が終わる", law: "shown state", history: { constructed: "a second recording" }, corrupt: corrupt("op 5", (v) => ({ ...v, hints: "↵キーを変更⇥ランチャーesc閉じる" })) },
  ],
});

oracleProperty({
  ...shared,
  id: "settled state",
  owns: ["src/features/settings/create-settings.ts#createSettings"],
  law: {
    statement:
      "設定画面は、Go の返事を待っていなければ、いつも、Go が最後に知らせた履歴の件数を出す。警告を見せているあいだは読み直さず、そのあいだに届いた知らせは、警告が消えたら（やめても、ほかの行へ移っても、変えても）出す。知らせがなければ、警告をやめても読み直さない。グローバルショートカットを止めているのは、記録しているあいだだけで、記録を esc、クリック、閉じることのどれでやめても、戻す。",
    authority: AUTHORITY,
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    for (const [i, want] of expected.settled.entries()) {
      const verdict = differs(`settled ${i + 1}`, "settled state", valueAt(trace, `settled ${i + 1}`), want, "件数が古いか、ショートカットの止め方が、記録しているかどうかと合わない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "警告が出ているあいだの知らせを捨てる", law: "settled state", history: { constructed: "news during a warning" }, corrupt: corrupt("settled 4", (v) => ({ ...v, summary: summaryOf(0) })) },
    { name: "記録をやめても、ショートカットを戻さない", law: "settled state", history: { constructed: "news while recording" }, corrupt: corrupt("settled 3", (v) => ({ ...v, suspended: true })) },
    { name: "警告を見せているあいだに読み直す", law: "settled state", history: { constructed: "news during a warning" }, corrupt: corrupt("settled 3", (v) => ({ ...v, reads: 1 })) },
  ],
});
