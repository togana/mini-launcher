/*
この oracle は、設定画面のキーとマウスの約束を受け持つ。どちらも、押したときに画面に見えていた行・値・警告に効く。
Go の返事が遅れても、断られても、そのあいだに何をしても、閉じて開き直しても、変わらない。受け持つコードは create-settings.ts#createSettings。

```ts
→ → ↓（1 つ目の → の返事が来る前に）   // → 2 つとも、→ を押した行の値を変える。↓ の先の行は変えない
← ↓（← の返事が来る前に）              // → 「履歴が消えます」と返ってきても、もう確かめない
← ← ↵（200 件の警告しか見えていない）   // → 50 件への変更を、確かめ済みとして送らない
→ →（1 つ目だけ断られる）              // → 2 つ目が済んでも、断られた理由を出したままにする
⌘V esc ↵（⌘V の返事が来る前に）        // → 次の記録は、前の記録の返事では終わらない
⌫ esc、開き直す（⌫ の返事が来る前に）   // → 断られても、開き直した画面には理由を出さない
← のあと、履歴が増える                  // → 警告を esc でやめたら、増えたあとの件数が出ている
開いてすぐ、履歴が増える                // → はじめに読んだあとで読み直し、増えたあとの件数を出す
```

なぜ「履歴が消える変更」の警告は、見てから ↵ を押したものだけに効かないといけないのか。↵ のあとでは、消えた履歴は戻らない。
Go への頼みは 1 つずつ順に送り、前の返事を待つ。そのあいだにも画面のキーは効くので、押したときと送るときとで、選んでいる行や
出ている警告が違うことがある。

- 押したときの行（pressed row）: Go に何を頼むか
- 見えているもの（shown state）: 行、値、警告と断られた理由、記録中のキー、キー案内
- 落ち着いたあと（settled state）: 履歴の件数と、読み直した回数と、グローバルショートカットを止めているか

モデルは、押したキーとクリックを「どの行の、どの警告への操作か」にして順に並べ、Go の返事のたびに 1 つずつ進める。
*/
import fc from "fast-check";
import { vi } from "vitest";
import { differs, oracleProperty, pass, type Observation } from "@tanstack/oracles";
import { css } from "../../../styled-system/css";
import type { OptionResult, SettingsView } from "../../api/wails";
import { CLIPBOARD, LAUNCHER, SETTINGS } from "../../test/backend";
import { openScreen } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並び ─────────────────────────────────────────────────

const KEYS = ["up", "down", "left", "right", "enter", "backspace", "escape", "chord", "numpad", "option", "shift", "repeat", "kana"] as const;
type Key = (typeof KEYS)[number];
// chord は ⌘V、numpad は ⌃ とテンキーの 1、kana は入力ソースの切り替えキー、repeat は ⌘V の押しっぱなしの繰り返し。
// option と shift は、その修飾キーを押し、もう押していれば離す。ほかのキーは、押して離す。
const MODIFIERS = ["option", "shift"] as const;
type Modifier = (typeof MODIFIERS)[number];
// answer は、待たせている Go の返事を 1 つ返す。fail は、断られるか、保存できないか、読めない。
// news は、履歴が 1 件増えた知らせ。close は、画面を閉じる。reopen は、開く。開いていれば、閉じて、すぐに開き直す。
// click は、行の番号と、行のどこを押すか（less は ‹、more は ›、confirm は「消して変更」）。hover は、マウスをその行へ動かす。
// 番号の -1 は、行と行のあいだの区切り。閉じているあいだはキーもマウスも届かないので、先に開いてから動かす。
const PARTS = ["row", "less", "more", "confirm"] as const;
type Part = (typeof PARTS)[number];
type Mouse = `click ${number} ${Part}` | `hover ${number}`;
type Op = Key | "answer" | "fail" | "news" | "close" | "reopen" | Mouse;
const DIVIDER = -1;
const CLICKS = [DIVIDER, 0, 1, 2, 3].flatMap((row) => PARTS.filter((part) => row > 1 || part === "row").map((part): Op => `click ${row} ${part}`));
const HOVERS = [DIVIDER, 0, 1, 2, 3].map((row): Op => `hover ${row}`);
// start は、はじめに選んでおく行。count と days は、はじめの値の番号。slow なら、変更のほかの返事（読み直し、ショートカットを止める・戻す）も待たせる。
// lacks は、Go から取れなかったもの。rows なら、設定の行が 1 つもない。views なら、ビューの一覧がない。
type History = { start: number; count: number; days: number; slow: boolean; lacks: "nothing" | "rows" | "views"; ops: Op[] };
const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom<Op>("left", "right", "up", "down") },
  { weight: 4, arbitrary: fc.constantFrom<Op>("enter", "backspace", "escape", "chord") },
  { weight: 1, arbitrary: fc.constantFrom<Op>("numpad", "option", "shift", "repeat", "kana") },
  { weight: 3, arbitrary: fc.constant<Op>("answer") },
  { weight: 1, arbitrary: fc.constant<Op>("fail") },
  { weight: 3, arbitrary: fc.constantFrom<Op>(...CLICKS) },
  { weight: 1, arbitrary: fc.constantFrom<Op>(...HOVERS) },
  { weight: 2, arbitrary: fc.constantFrom<Op>("news", "close", "reopen") },
);
const MAX_OPS = 12;
const historyArb: fc.Arbitrary<History> = fc.record({
  start: fc.nat(3),
  count: fc.nat(2),
  days: fc.nat(2),
  slow: fc.oneof({ weight: 3, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
  lacks: fc.oneof(
    { weight: 28, arbitrary: fc.constant("nothing" as const) },
    { weight: 1, arbitrary: fc.constant("rows" as const) },
    { weight: 1, arbitrary: fc.constant("views" as const) },
  ),
  ops: fc.array(opArb, { minLength: 1, maxLength: MAX_OPS }),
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
// 記録中に押したキーを、Go に渡すときの名前。修飾キーは、⌃ ⌥ ⇧ ⌘ の順に並べる。
const RECORDED: Partial<Record<Key, string>> = {
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", enter: "Enter", backspace: "Backspace", escape: "Escape", chord: "V", numpad: "Numpad1",
};
const SYMBOLS: Record<Modifier, string> = { option: "⌥", shift: "⇧" };
const accelerator = (key: Key, down: Modifier[]) =>
  [key === "numpad" && "Ctrl", down.includes("option") && "Option", down.includes("shift") && "Shift", key === "chord" && "Cmd", RECORDED[key]].filter(Boolean).join("+");

// Go が持っているものか、画面が最後に読んだもの。values は行ごとの値、news は履歴の件数。
type Snapshot = { values: (number | string)[]; news: number };
type Warning = { row: number; value: number };
type Take = { row: number };
// 押したキーが頼んだこと。row は押したときに選んでいた行、warning は押したときに見えていた警告、take は押したときの記録。
// again は、警告が消えるまで待たせた読み直しを、消えたのでもう一度頼むもの。
type Intent =
  | { t: "step"; row: number; by: 1 | -1 }
  | { t: "confirm"; warning: Warning }
  | { t: "reset"; row: number }
  | { t: "record"; take: Take; keys: string }
  | { t: "suspend" }
  | { t: "resume" }
  | { t: "read"; again?: true };
// Go の返事を待っている頼み。old は、頼んだあとに画面を閉じたもの。
type Asked = { old: boolean } & (
  | { t: "suspend" | "resume" }
  | { t: "read"; found: Snapshot }
  | { t: "change"; row: number; value: number | string; sure: boolean; take?: Take }
);
type Call = { method: "SetOption" | "SetShortcut" | "ResetShortcut"; args: unknown[] };
// strong は、説明の文を目立たせているか。
type Shown = { row: number; rows: string[]; note: string; strong: boolean; hints: string };
const BLANK: Shown = { row: -1, rows: [], note: "", strong: false, hints: "esc閉じる" };
// Go の返事を待っているあいだは、まだ決まらないので null。summary は、警告を見せているあいだは決めない。
// resumes は、ショートカットを戻すよう頼んだ回数。reads は、知らせか esc で設定を読み直した回数と、警告を見せているあいだに読み直した回数。
type Settled = { summary: string | null; suspended: boolean; resumes: number; reads: number | null } | null;
type Expected = { calls: Call[]; errors: string[]; shown: Shown[]; settled: Settled[] };
const summaryOf = (count: number) => `クリップボード履歴 ${count} 件`;
const STATES = [
  "moved before the answer", "warning arrives after moving", "enter before the next warning", "confirmed", "next recording gets an old answer",
  "failed after moving", "reset before the answer", "stepped twice", "recorded", "recording refused", "warning put away", "failed past a warning",
  "reopened before the answer", "refused after reopening", "answered while closed", "closed with a change behind a reread", "closed while recording",
  "news during a warning", "news while recording",
  "clicked away from a recording", "clicked the confirm button", "pointer left a warning", "first pointer move", "first pointer move after reopening",
  "reset refused", "stepped back to the kept value", "changed after a refusal", "no rows",
  "reread held back by a warning", "reread held back again", "reason outlives a queued change", "warning ended by another row", "news while closed", "closed by escape",
  "closed during a reread", "news before the first answer", "reread failed", "modifier shown", "modifier released", "recording starts with a modifier down",
  "refused with a modifier down", "ignored while recording", "recorded by its place", "clicked between the rows", "pointer between the rows",
  "no views", "stopped at the last row", "shortcut reset", "pointer while recording", "closed with a reason showing",
] as const;

function simulate(h: History): Expected & { states: string[] } {
  const states = new Set<string>();
  const go: Snapshot = { values: [ROWS[0].default, "⌃⌥C", COUNTS[h.count], DAYS[h.days]], news: 0 };
  const copy = (): Snapshot => ({ values: [...go.values], news: go.news });
  // 閉じているあいだと、開いてから最初の返事が来るまでは、まだ何も読んでいない。
  let view: Snapshot | null = copy();
  let open = true;
  let row = h.start;
  let warning: Warning | null = null;
  let reason = "";
  let take: Take | null = null;
  // いま押している修飾キーと、記録の行に出しているもの。
  let down: Modifier[] = [];
  let held: Modifier[] = [];
  const waiting: Intent[] = [];
  let asked: Asked | null = null;
  let armed = false;
  // 閉じる前も数えて、マウスが動いたことがあるか。
  let moved = false;
  let reads = 0;
  let resumes = 0;
  // 警告を見せているあいだに、待たせた読み直しがあるか。
  let missed = false;
  const calls: Call[] = [];
  const errors: string[] = [];

  // 返事の中身は、頼んだときのもの。
  const read = () => {
    reads++;
    missed = false;
    if (h.slow) asked = { t: "read", found: copy(), old: false };
    else view = copy();
  };
  const dismiss = () => {
    if (warning && missed) waiting.push({ t: "read", again: true });
    warning = null;
  };
  const ask = (method: Call["method"], args: unknown[], change: { row: number; value: number | string; sure: boolean; take?: Take }) => {
    asked = { t: "change", old: false, ...change };
    calls.push({ method, args });
  };
  const choose = (at: number, value: number, sure: boolean) => {
    if (value !== view!.values[at]) return ask("SetOption", ["clipboard", ROWS[at].id, value, sure], { row: at, value, sure });
    if (warning) states.add("stepped back to the kept value");
    dismiss();
  };
  // 前の返事が済んだものから、順に Go に頼む。
  const send = (intent: Intent) => {
    if (intent.t === "suspend" || intent.t === "resume") {
      if (h.slow) asked = { t: intent.t, old: false };
    } else if (intent.t === "read") {
      if (!warning) return read();
      states.add(intent.again ? "reread held back again" : "reread held back by a warning");
      missed = true;
    } else if (intent.t === "step") {
      const { choices } = ROWS[intent.row];
      const from = warning?.row === intent.row ? warning.value : (view!.values[intent.row] as number);
      const next = choices?.[choices.indexOf(from) + intent.by];
      if (next !== undefined) choose(intent.row, next, false);
    } else if (intent.t === "confirm") {
      if (warning === intent.warning) choose(intent.warning.row, intent.warning.value, true);
      else states.add("enter before the next warning");
    } else if (intent.t === "reset") {
      const { choices, default: to, id } = ROWS[intent.row];
      if (view!.values[intent.row] === to) return;
      if (choices) choose(intent.row, to as number, false);
      else ask("ResetShortcut", [id], { row: intent.row, value: to, sure: true });
    } else if (take === intent.take) ask("SetShortcut", [ROWS[take.row].id, intent.keys], { row: take.row, value: intent.keys, sure: true, take });
  };
  const pump = () => {
    while (!asked && waiting.length) send(waiting.shift()!);
  };

  const stop = () => {
    take = null;
    reason = "";
    resumes++;
    waiting.push({ t: "resume" }, { t: "read" });
  };
  const answer = (ok: boolean) => {
    if (!asked) return;
    const reply: Asked = asked;
    asked = null;
    if (!open) states.add("answered while closed");
    if (reply.t !== "change") {
      if (!ok) {
        if (reply.t === "read") states.add("reread failed");
        errors.push(`Error: ${REFUSED}`);
      } else if (reply.t === "read" && !reply.old) view = reply.found;
      return;
    }
    const { row: at, value, sure } = reply;
    // 値を減らすと履歴が消えるので、Go は確かめるまで変えない。
    const unsure = ok && !sure && value < go.values[at];
    if (ok && !unsure) go.values[at] = value;
    if (reply.old) {
      if (!ok) states.add("refused after reopening");
      return;
    }
    if (at !== row) states.add(ok ? "moved before the answer" : "failed after moving");
    if (reply.take) {
      if (take !== reply.take) {
        if (take) states.add("next recording gets an old answer");
      } else if (ok) {
        states.add("recorded");
        if (String(value).endsWith("Numpad1")) states.add("recorded by its place");
        stop();
      } else {
        states.add("recording refused");
        if (held.length) states.add("refused with a modifier down");
        reason = REFUSED;
        held = [];
      }
    } else if (unsure) {
      // ほかの行へ移っていたら、確かめない。
      if (at === row) warning = { row: at, value: value as number };
      else states.add("warning arrives after moving");
    } else {
      if (warning && warning.row !== at) states.add("warning ended by another row");
      if (!ok && warning?.row === at) states.add("failed past a warning");
      if (!ok && !ROWS[at].choices) states.add("reset refused");
      if (ok && !ROWS[at].choices) states.add("shortcut reset");
      if (ok && sure && ROWS[at].choices) states.add("confirmed");
      if (ok && reason) states.add("reason outlives a queued change");
      warning = null;
      if (!ok) reason = REFUSED;
      read();
    }
  };

  const select = (next: number) => {
    if (next === row) return;
    row = next;
    dismiss();
    reason = "";
  };
  const start = () => {
    take = { row };
    held = [];
    reason = "";
    waiting.push({ t: "suspend" });
  };
  const change = (intent: Intent) => {
    if (reason) states.add("changed after a refusal");
    reason = "";
    waiting.push(intent);
  };
  const step = (by: 1 | -1) => {
    if (asked && ROWS[row].choices) states.add("stepped twice");
    change({ t: "step", row, by });
  };
  // 閉じたら、まだ頼んでいないことは、もう頼まない。止めたショートカットを戻すことだけは、必ず頼む。
  const close = () => {
    if (asked) asked.old = true;
    if (asked?.t === "read") states.add("closed during a reread");
    if (reason) states.add("closed with a reason showing");
    if (take) {
      states.add("closed while recording");
      stop();
    }
    // 読み直しの後ろで待っている変更は、送ってしまいやすい。読み直しが先に動くと、閉じて空にした行がまたそろうため。
    const reread = waiting.findIndex((intent) => intent.t === "read");
    if (reread >= 0 && waiting.slice(reread).some((intent) => intent.t === "step" || intent.t === "reset")) states.add("closed with a change behind a reread");
    waiting.splice(0, waiting.length, ...waiting.filter((intent) => intent.t === "resume"));
    open = armed = false;
    view = warning = null;
    row = 0;
    reason = "";
  };
  const show = () => {
    if (asked) states.add("reopened before the answer");
    close();
    open = true;
    waiting.push({ t: "read" });
  };
  const visible = () => view !== null && h.lacks !== "rows";
  const mouse = (op: Mouse) => {
    if (!visible()) return; // 押すものも、動かす先もない
    const [kind, at, part] = op.split(" ") as ["click" | "hover", string, Part];
    const to = Number(at);
    if (kind === "hover") {
      // 開いて最初の 1 回は、動いたとみなさない。
      if (!armed) states.add(moved ? "first pointer move after reopening" : "first pointer move");
      else if (to === DIVIDER) states.add("pointer between the rows");
      else if (take) states.add("pointer while recording");
      else {
        if (warning && to !== row) states.add("pointer left a warning");
        select(to);
      }
      armed = moved = true;
      return;
    }
    if (to === DIVIDER) return void states.add("clicked between the rows");
    const { choices } = ROWS[to];
    const by = part === "less" ? -1 : 1;
    if (part === "confirm" && warning?.row !== to) return; // ボタンが出ていない
    if ((part === "less" || part === "more") && choices![choices!.indexOf(warning?.row === to ? warning.value : (view!.values[to] as number)) + by] === undefined) return; // 押せない
    if (take) {
      if (to !== row) states.add("clicked away from a recording");
      stop();
      return select(to);
    }
    select(to);
    if (part === "confirm") {
      states.add("clicked the confirm button");
      change({ t: "confirm", warning: warning! });
    } else if (part !== "row") step(by);
    else if (!choices) {
      if (held.length) states.add("recording starts with a modifier down");
      start();
    }
  };
  const press = (key: Key) => {
    if (key === "option" || key === "shift") {
      if (take) states.add(down.includes(key) ? "modifier released" : "modifier shown");
      down = MODIFIERS.filter((modifier) => (modifier === key) !== down.includes(modifier));
      if (take) held = down;
    }
    if (take) {
      if (key === "escape" && !down.length) stop();
      else if (RECORDED[key]) waiting.push({ t: "record", take, keys: accelerator(key, down) });
      else if (key === "repeat" || key === "kana") states.add("ignored while recording");
    } else if (key === "escape") {
      if (warning) {
        states.add("warning put away");
        dismiss();
      } else {
        states.add("closed by escape");
        close();
      }
    } else if (!visible()) {
      if (view) states.add("no rows");
    } else if (key === "up" || key === "down") {
      if (key === "down" && row === ROWS.length - 1) states.add("stopped at the last row");
      select(Math.max(0, Math.min(ROWS.length - 1, row + (key === "up" ? -1 : 1))));
    } else if (key === "left" || key === "right") step(key === "left" ? -1 : 1);
    else if (key === "enter") {
      if (warning) change({ t: "confirm", warning });
      else if (!ROWS[row].choices) start();
    } else if (key === "backspace") {
      if (asked) states.add("reset before the answer");
      change({ t: "reset", row });
    }
  };

  const look = (): Shown => {
    if (!view || !visible()) return BLANK;
    const { values } = view;
    const { choices, note, default: to } = ROWS[row];
    const tab = h.lacks === "views" ? "" : "⇥ランチャー";
    if (!tab) states.add("no views");
    const hints = take
      ? "esc取り消し"
      : warning
        ? "↵消して変更esc取り消し"
        : `${choices ? "← →変更" : "↵キーを変更"}${values[row] === to ? "" : "⌫既定に戻す"}${tab}esc閉じる`;
    return {
      row,
      rows: ROWS.map((r, i) => {
        if (take?.row === i) return `${r.label}${held.map((modifier) => SYMBOLS[modifier]).join("")}${held.length ? "＋ キー" : "キーを押してください"}`;
        const unsure = warning?.row === i;
        return `${r.label}${unsure ? warning!.value : values[i]}${r.unit ?? ""}${unsure ? "消して変更" : ""}`;
      }),
      note: take ? (reason ? `${reason}\n別のキーを押すか、esc で取り消してください。` : RECORDING_NOTE) : warning ? warningOf(ROWS[warning.row], warning.value) : reason || note,
      strong: warning !== null || reason !== "",
      hints,
    };
  };

  const settled: Settled[] = [];
  const shown = opsOf(h).map((op) => {
    const counted = !asked && (op === "news" || op === "escape");
    reads = 0;
    if (!open && (isKey(op) || isMouse(op))) {
      show();
      pump();
    }
    if (op === "answer" || op === "fail") answer(op === "answer");
    else if (op === "reopen") show();
    else if (op === "close") {
      if (open) close();
    } else if (op === "news") {
      go.news++;
      if (warning) states.add("news during a warning");
      if (take) states.add("news while recording");
      if (open && !view) states.add("news before the first answer");
      if (!open) states.add("news while closed");
      else waiting.push({ t: "read" });
    } else if (isMouse(op)) mouse(op);
    else press(op);
    pump();
    settled.push(asked ? null : { summary: warning ? null : view ? summaryOf(view.news) : "", suspended: take !== null, resumes, reads: warning || counted ? reads : null });
    return look();
  });
  return { calls, errors, shown, settled, states: [...states] };
}
const isMouse = (op: Op): op is Mouse => op.includes(" ");
const isKey = (op: Op): op is Key => (KEYS as readonly string[]).includes(op);
// 最後に、待たせている返事をすべて返す。1 つの操作から待つ返事は、変更の 1 つか、slow なら、変更、戻す、読み直しの 3 つまで。
const opsOf = (h: History): Op[] => [...h.ops, ...Array<Op>(h.ops.length * (h.slow ? 3 : 1)).fill("answer")];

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
  numpad: ["1", { code: "Numpad1", ctrlKey: true }],
  option: ["Alt", { code: "AltLeft" }],
  shift: ["Shift", { code: "ShiftLeft" }],
  repeat: ["v", { code: "KeyV", metaKey: true, repeat: true }],
  kana: ["KanaMode", { code: "Lang1" }],
};
const STRONG = css({ fontWeight: 500 });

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
  // Go の代わり。設定を持ち、変更の返事は、返せと言われるまで待たせる。slow なら、ほかの返事も待たせる。
  const state: SettingsView = { ...structuredClone(SETTINGS), summary: summaryOf(0), options: [choice(ROWS[2], COUNTS[h.count]), choice(ROWS[3], DAYS[h.days])] };
  if (h.lacks === "rows") state.shortcuts = state.options = [];
  const held: ((ok: boolean) => void)[] = [];
  let slow = false;
  let overlapped = false;
  const hold = <T,>(answer: () => T) =>
    new Promise<T>((resolve, reject) => {
      held.push((ok) => (ok ? resolve(answer()) : reject(new Error(REFUSED))));
      overlapped ||= held.length > 1;
    });
  const shortcut = (id: string) => state.shortcuts.find((s) => s.id === id)!;
  Object.assign(backend.handlers, {
    Views: () => (h.lacks === "views" ? [] : [LAUNCHER, CLIPBOARD]),
    Settings: () => {
      const found = structuredClone(state);
      return slow ? hold(() => found) : found;
    },
    SuspendShortcuts: () => (slow ? hold(() => {}) : undefined),
    ResumeShortcuts: () => (slow ? hold(() => {}) : undefined),
    SetOption: (_plugin: string, id: string, value: number, confirmed: boolean) =>
      hold((): OptionResult => {
        const option = state.options.find((o) => o.id === id)!;
        if (value < option.value && !confirmed) return { applied: false, warning: warningOf(ROWS.find((r) => r.id === id)!, value) };
        option.value = value;
        return { applied: true, warning: "" };
      }),
    SetShortcut: (id: string, accelerator: string) => hold(() => void Object.assign(shortcut(id), { accelerator, keys: [accelerator], isDefault: false })),
    ResetShortcut: (id: string) => hold(() => void Object.assign(shortcut(id), { keys: [ROWS.find((r) => r.id === id)!.default], isDefault: true })),
  });
  // 開くまで待たない。開かなければ、何も見えていないことを法則が見る。
  const screen = await openScreen(backend, "settings", () => true);
  const down = new Set<Key>();
  const press = async (key: Key) => {
    const [name, init] = INIT[key];
    const modifier = key === "option" || key === "shift";
    if (modifier && !down.delete(key)) down.add(key);
    const flags = { altKey: down.has("option"), shiftKey: down.has("shift") };
    if (!modifier || down.has(key)) screen.key(name, { ...flags, ...init });
    await screen.idle();
    if (!modifier || !down.has(key)) screen.keyup(name, flags);
    await screen.idle();
  };
  // 出ていないものや、押せないボタンは、押しても何も起きない。
  const mouse = (op: Mouse, i: number) => {
    const [kind, at, part] = op.split(" ");
    const row = Number(at) === DIVIDER ? screen.$("#settings-list [role=presentation]") : screen.settingRows()[Number(at)];
    if (!row) return;
    if (kind === "hover") return screen.move(row, 10, 100 + i);
    const target = { row, less: row.querySelector("[data-step='-1']"), more: row.querySelector("[data-step='1']"), confirm: row.querySelector("[data-confirm]") }[part as Part];
    if (target && !(target as HTMLButtonElement).disabled) screen.click(target);
  };
  // Go は、画面が空になってから頼まれて、ウィンドウを隠す。
  const hidden = () => backend.argsOf("Hide").some(([token]) => token === screen.token());
  let news = 0;
  try {
    for (let i = 0; i < h.start; i++) await press("down");
    backend.forget();
    slow = h.slow;
    const count = (method: string) => backend.argsOf(method).length;
    for (const [i, op] of opsOf(h).entries()) {
      const counted = !held.length && (op === "news" || op === "escape");
      const before = count("Settings");
      if (hidden() && (isKey(op) || isMouse(op))) {
        screen.show("settings");
        await screen.idle();
      }
      if (op === "answer" || op === "fail") held.shift()?.(op === "answer");
      else if (op === "news") {
        state.summary = summaryOf(++news);
        backend.emit("changed", "clipboard");
      } else if (op === "reopen") screen.show("settings");
      else if (op === "close") {
        backend.emit("close", undefined);
        await screen.idle();
      } else if (isMouse(op)) mouse(op, i);
      else await press(op);
      await screen.idle();
      observe(`op ${i + 1}`, {
        row: screen.settingRows().findIndex((r) => r.getAttribute("aria-selected") === "true"),
        rows: screen.settingRows().map((r) => r.textContent),
        note: screen.note(),
        strong: screen.$("#settings-note")!.classList.contains(STRONG),
        hints: screen.hints(),
      });
      const warned = screen.hints().includes("消して変更");
      const stops = backend.calls.filter((c) => /^(Suspend|Resume)Shortcuts$/.test(c.method));
      observe(`settled ${i + 1}`, held.length ? null : {
        summary: warned ? null : screen.text("#usage-amount"),
        suspended: stops.at(-1)?.method === "SuspendShortcuts",
        resumes: count("ResumeShortcuts"),
        reads: warned || counted ? count("Settings") - before : null,
      });
    }
    observe("overlapped", overlapped);
    observe("calls", backend.calls.filter((c) => /^(SetOption|SetShortcut|ResetShortcut)$/.test(c.method)).map(({ method, args }) => ({ method, args })));
  } finally {
    screen.dispose();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const corrupt = (checkpoint: string, change: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: change(o.value) } : o));
const constructed = (name: string, enters: string[], from: Partial<Omit<History, "ops">>, prefix: Op[]) => ({
  name,
  enters,
  build: (g: History): History => ({ start: 0, count: 1, days: 1, slow: false, lacks: "nothing", ...from, ops: [...prefix, ...g.ops].slice(0, MAX_OPS) }),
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
  constructed("answered while closed", ["closed with a change behind a reread", "answered while closed"], { start: 2, count: 0, days: 1 }, ["right", "news", "right", "close", "answer", "reopen"]),
  constructed("reopened while recording", ["closed while recording"], { start: 0, count: 1, days: 1 }, ["enter", "chord", "reopen", "answer"]),
  constructed("the pointer after reopening", ["first pointer move after reopening"], { start: 0, count: 1, days: 1 }, ["hover 1", "reopen", "hover 3"]),
  constructed("a change after a refusal", ["changed after a refusal"], { start: 2, count: 0, days: 1 }, ["right", "fail", "right", "answer"]),
  constructed("no rows", ["no rows"], { lacks: "rows" }, ["enter", "left", "backspace", "down", "news"]),
  constructed("news during a warning", ["news during a warning", "warning put away"], { start: 2, count: 1, days: 1 }, ["left", "answer", "news", "escape"]),
  constructed("news, then a step back", ["news during a warning", "stepped back to the kept value"], { start: 2, count: 1, days: 1 }, ["left", "answer", "news", "right"]),
  constructed("a warning put away without news", ["warning put away"], { start: 2, count: 1, days: 1 }, ["left", "answer", "escape", "news"]),
  constructed("a reset refused", ["reset refused"], { start: 1, count: 1, days: 1 }, ["backspace", "fail"]),
  constructed("news while recording", ["news while recording"], { start: 0, count: 1, days: 1 }, ["enter", "news", "escape"]),
  constructed("a click away from a recording", ["clicked away from a recording", "next recording gets an old answer"], { start: 0, count: 1, days: 1 }, ["enter", "chord", "click 1 row", "click 1 row", "answer"]),
  constructed("the confirm button", ["clicked the confirm button", "confirmed"], { start: 0, count: 2, days: 1 }, ["click 2 less", "answer", "click 2 confirm", "answer"]),
  constructed("the pointer leaves a warning", ["first pointer move", "pointer left a warning"], { start: 2, count: 1, days: 1 }, ["hover 0", "left", "answer", "hover 3", "enter"]),
  constructed("recorded after a refusal", ["recording refused", "recorded"], { start: 0, count: 1, days: 1 }, ["enter", "chord", "fail", "chord", "answer"]),
  constructed("a reread behind a warning", ["reread held back by a warning"], { start: 2, count: 2 }, ["left", "up", "enter", "escape", "down", "answer", "escape"]),
  constructed("a reread behind the next warning", ["reread held back again"], { start: 2, count: 2 }, ["left", "answer", "news", "left", "escape", "answer", "escape"]),
  constructed("a refusal, then a queued change", ["reason outlives a queued change"], { start: 2, count: 0 }, ["right", "right", "fail", "answer"]),
  constructed("another row's change during a warning", ["warning ended by another row"], { start: 2, count: 2 }, ["left", "down", "right", "up", "answer", "answer"]),
  constructed("another row's reset during a warning", ["warning ended by another row", "shortcut reset"], { start: 2, count: 2 }, ["left", "up", "backspace", "down", "answer", "answer"]),
  constructed("news while closed", ["news while closed", "closed by escape"], {}, ["escape", "news", "close", "reopen"]),
  constructed("closed during a reread", ["closed during a reread", "answered while closed"], { slow: true }, ["news", "close", "answer", "reopen", "answer"]),
  constructed("news before the first answer", ["news before the first answer"], { slow: true }, ["reopen", "news", "answer", "answer"]),
  constructed("a failed reread", ["reread failed"], { start: 2, count: 0, slow: true }, ["right", "answer", "fail", "right", "answer", "answer"]),
  constructed("modifiers", ["modifier shown", "modifier released", "refused with a modifier down", "ignored while recording"], {}, ["enter", "option", "shift", "option", "chord", "fail", "kana", "shift"]),
  constructed("a modifier held into the next recording", ["recording starts with a modifier down"], {}, ["enter", "option", "click 1 row", "click 1 row"]),
  constructed("escape with a modifier", ["modifier shown", "recorded"], {}, ["enter", "option", "escape", "answer"]),
  constructed("keys that are not recorded", ["ignored while recording", "recorded by its place"], {}, ["enter", "repeat", "kana", "numpad", "answer"]),
  constructed("between the rows", ["pointer between the rows", "clicked between the rows"], { start: 2 }, ["hover 1", "hover -1", "hover 0", "click -1 row", "enter", "click -1 row"]),
  constructed("the pointer while recording", ["pointer while recording"], {}, ["hover 1", "enter", "hover 3"]),
  constructed("reopened with a reason showing", ["closed with a reason showing"], { start: 2, count: 0 }, ["right", "fail", "reopen"]),
  constructed("no views", ["no views"], { lacks: "views" }, ["down"]),
  constructed("the last row", ["stopped at the last row"], { start: 3 }, ["left", "answer", "down"]),
  constructed("a shortcut reset", ["shortcut reset"], { start: 1 }, ["backspace", "answer"]),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];
const AUTHORITY =
  "settings.test.tsx「ほかの行へ移ると取り消す」「確かめが要る値は保存せず、変更後の値と警告と「消して変更」を出す」「↵ で確かめ済みとして保存する」「⌫ で既定の値に戻す」「Go に断られたら理由を出して、記録を続ける」「esc は記録だけを取り消す」「保存に失敗したら理由を出し、値は Go の持つものに戻す」「記録中にほかの行を押すと、記録をやめてその行を選ぶ」「記録中はマウスを動かしても行を移らない」「記録中に画面が閉じたら、グローバルショートカットを戻す」「設定画面を出している間は、どのビューの知らせでも読み直す」「確かめを待つ間は、Go から変更の知らせが来ても読み直さない」「元の値まで戻すと、Go に聞かずに取り消す」「押している修飾キーを見せる」「押しっぱなしの繰り返しと、入力ソースの切り替えキーは無視する」「記録できないキーは、そのままの名前で Go に判断させる」「⇥ は最初のビューへ、esc は閉じる」; plugin.go の SetOption の confirmed（確かめるまで変えない）; Decision by togana (GitHub togana), 2026-12-25: 変更に失敗した理由は、次に変更のキーかボタンを押すか、行を移るか、記録を始めるか終えるまで残す。Go のどの返事が遅れても、失敗しても、約束を守る。警告は、あとから頼んだ変更が済むか断られても消える。設定の行の数は、動いているあいだ変わらないものとする。行の外のクリック、閉じているあいだの知らせ、警告と失敗した理由の目立たせ方、ショートカットを戻す頼みの回数、⇥ の案内は、いまの動きを約束にする。";
const LIMITS =
  "設定の行の数は、動いているあいだ変わらない。前の返事を待つあいだに閉じたら、まだ Go に送っていない変更は送らない。Go に送ったあとで esc を押しても、送ったショートカットは取り消せない。";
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
      "設定画面で押したどのキーもクリックも、Go への頼みは、押したときに選んでいたか、クリックした行についてだけ。行の外のクリックでは、何も頼まない。前の返事を待つあいだに行を移っても、移った先の行は変えない。「消して変更」の ↵ とボタンは、押したときに見えていた警告の変更にだけ効き、その警告がもう出ていなければ何も頼まない。記録したキーは、そのとき記録していた行にだけ、記録が続いていれば割り当てる。押しっぱなしの繰り返しと、入力ソースの切り替えキーは、記録しない。頼みは押した順に、1 つずつ送り、前の頼みが断られても、続きを送る。",
    authority: AUTHORITY,
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) =>
    differs("errors", "pressed row", valueAt(trace, "errors"), expected.errors, "操作の途中で、画面の処理が落ちた") ??
    differs("overlapped", "pressed row", valueAt(trace, "overlapped"), false, "前の返事を待たずに、次を Go に頼んだ") ??
    differs("calls", "pressed row", valueAt(trace, "calls"), expected.calls, "押したときに見えていたものと、違うことを Go に頼んだ") ??
    pass,
  calibrations: [
    { name: "移った先の行を変える", law: "pressed row", history: { constructed: "two steps, then the next row" }, corrupt: corrupt("calls", (v) => v.map((c: Call, i: number) => (i === 1 ? { ...c, args: ["clipboard", "keepDays", 30, false] } : c))) },
    { name: "見ていない警告を、確かめ済みにする", law: "pressed row", history: { constructed: "enter on the last warning" }, corrupt: corrupt("calls", (v) => [...v, { method: "SetOption", args: ["clipboard", "maxEntries", 50, true] }]) },
    { name: "行の外のクリックで、選んでいる行の値を変える", law: "pressed row", history: { constructed: "between the rows" }, corrupt: corrupt("calls", (v) => [{ method: "SetOption", args: ["clipboard", "maxEntries", 500, false] }, ...v]) },
    { name: "押しっぱなしの繰り返しを記録する", law: "pressed row", history: { constructed: "keys that are not recorded" }, corrupt: corrupt("calls", (v) => [{ method: "SetShortcut", args: ["launcher", "Cmd+V"] }, ...v]) },
    { name: "断られたあとの変更を送らない", law: "pressed row", history: { constructed: "a refusal, then a queued change" }, corrupt: corrupt("calls", (v) => v.slice(0, 1)) },
    { name: "前の返事を待たずに、次を送る", law: "pressed row", history: { constructed: "two steps, then the next row" }, corrupt: corrupt("overlapped", () => true) },
  ],
});

oracleProperty({
  ...shared,
  id: "shown state",
  owns: ["src/features/settings/create-settings.ts#createSettings"],
  law: {
    statement:
      "設定画面は、開いているあいだ、いつも、選んでいる行と、Go から最後に読めた値を出す。値の変更が済むか断られるか、記録が終わったら、読み直す（警告を見せているあいだは、消えるまで待つ）。閉じているあいだと、開いてからはじめて読めるまでは、何も出さない。確かめを待つ値と警告が出るのは、返事が来たときにその行を選んでいるあいだだけで、ほかの行へ移るか、esc を押すか、元の値まで戻すか、あとから頼んだ変更が済むか断られると消える。閉じて開き直したら、前の回に頼んだことの警告も、断られた理由も出さない。記録は、その記録で押したキーを Go が受けたときと、esc、行のクリック、閉じることでだけ終わり、前の記録への返事では、終わりも、断られた理由を出しもしない。変更に失敗した理由は、ほかの行へ移っていても出し、そのあとに、変更のキーかボタンを押すか、行を移るか、記録を始めるか終えるまで残す。警告と、失敗した理由は、目立たせる。記録中は、修飾キーを押すか離すたびに、いま押しているものを見せる。記録を始めたときと、断られたときは、いったん消す。ビューの一覧がなければ、⇥ の案内を出さない。",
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
    { name: "閉じているのに、行を残す", law: "shown state", history: { constructed: "news while closed" }, corrupt: corrupt("op 1", (v) => ({ ...v, row: 0 })) },
    { name: "ほかの行の変更が済んでも、警告を残す", law: "shown state", history: { constructed: "another row's change during a warning" }, corrupt: corrupt("op 6", (v) => ({ ...v, hints: "↵消して変更esc取り消し" })) },
    { name: "断られた理由を、もう押してあった変更で消す", law: "shown state", history: { constructed: "a refusal, then a queued change" }, corrupt: corrupt("op 4", (v) => ({ ...v, note: COUNT_NOTE, strong: false })) },
    { name: "断られた理由を目立たせない", law: "shown state", history: { constructed: "a failure after moving" }, corrupt: corrupt("op 3", (v) => ({ ...v, strong: false })) },
    { name: "押している修飾キーを見せない", law: "shown state", history: { constructed: "modifiers" }, corrupt: corrupt("op 2", (v) => ({ ...v, rows: ["ランチャーを開くキーを押してください", ...v.rows.slice(1)] })) },
    { name: "行き先のない ⇥ を案内する", law: "shown state", history: { constructed: "no views" }, corrupt: corrupt("op 1", (v) => ({ ...v, hints: v.hints.replace("esc", "⇥ランチャーesc") })) },
  ],
});

oracleProperty({
  ...shared,
  id: "settled state",
  owns: ["src/features/settings/create-settings.ts#createSettings"],
  law: {
    statement:
      "設定画面は、開いていて、Go の返事を待っていなければ、いつも、Go が最後に知らせた履歴の件数を出す。読み直せなければ、前の件数のままにする。警告を見せているあいだは読み直さず、そのあいだに届いた知らせと、待たせた読み直しは、警告が消えたら（やめても、ほかの行へ移っても、変えても）、まとめて 1 回で読む。どちらもなければ、警告をやめても読み直さない。閉じているあいだは、知らせが来ても読み直さない。グローバルショートカットを止めているのは、記録しているあいだだけで、記録が終わるたびに（Go が受けても、esc、クリック、閉じることのどれでやめても）、戻すよう 1 回だけ頼む。",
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
    { name: "開いてすぐの知らせを捨てる", law: "settled state", history: { constructed: "news before the first answer" }, corrupt: corrupt("settled 4", (v) => ({ ...v, summary: summaryOf(0) })) },
    { name: "閉じているあいだに読み直す", law: "settled state", history: { constructed: "news while closed" }, corrupt: corrupt("settled 2", (v) => ({ ...v, reads: 1 })) },
    { name: "記録をやめると、ショートカットを 2 回戻す", law: "settled state", history: { constructed: "news while recording" }, corrupt: corrupt("settled 3", (v) => ({ ...v, resumes: 2 })) },
  ],
});
