/*
この oracle は、ランチャーとクリップボード履歴の一覧の約束を受け持つ。Go の返事がいつ、どの順に届いても、↵ は打った文字の結果に、
⌃X は選んだ行に効き、選んだ行も、読んでいたプレビューも、勝手に変わらない。受け持つコードは create-launcher.ts#createLauncher。
キーとマウスと知らせは、画面（create-panel.ts）を通して送る。検索の欄がつづりを確認しないことと、画像を持ち出せないことと、選んだ画像が
プレビューに出ることも受け持つ（header.tsx#Header、result-list.tsx#RowImage、preview.tsx#PreviewImage）。
一覧の行と、行がないときの言葉（result-list.tsx）、プレビューの時刻（preview.tsx）も、選んだ行と結果の言葉の約束で受け持つ。

```ts
a ↵（a の結果が来る前に）              // → a の結果の先頭を実行する。前の一覧の行は実行しない
a ↵ b（a の結果が来る前に）            // → 打ち直したので、何も実行しない
履歴が増えた知らせ ↓（検索し直す間に）   // → 結果が来ても、↓ で選んだ行のまま
⌃X ⌃X（消し終わる前に）                // → 消すのは 1 行だけ。次は隣の行を選ぶ
↵ が失敗、一覧が変わった知らせ           // → 検索し直しが何度起きても、実行しようとした行のまま
知らせの前に頼んだプレビュー             // → 知らせのあとに届いても、覚えておいて出したりしない
プレビューを送って読む、履歴が増えた知らせ  // → 取り直しても、読んでいた位置のまま
一覧かプレビューの画像をドラッグする       // → 画像は持ち出せない
画像の行を選ぶ、画像を読み終わる           // → プレビューに画像が出る
開いて 1 分たってから ↓                 // → プレビューの「3分前」は、行の「3分前」と同じ
```

なぜ ↵ は「検索の返事が来たら、選んでいる行を実行する」では足りないのか。返事が来るまで、一覧には前の文字の結果が残っている。
待っていた検索がほかの検索に追い越されると、残っている行は、打った文字とは関係のないものになる。

- 打った文字の行（typed row）: Go に実行と削除を頼むもの
- 選んだ行（kept row）: 一覧と選んでいる行、失敗の理由
- 新しいプレビュー（fresh preview）: プレビューの中身と位置、文字を選べること
- 見える行（seen row）: 一覧を送った位置
- 結果の言葉（result words）: 行がないときの言葉と、行とプレビューの「3分前」
- つづり（plain query）: 検索の欄の、つづりの確認
- 画像（held images）: 行のアイコンとサムネイル、プレビューの画像の、ドラッグ
- 出た画像（shown image）: 読み終わった画像が、プレビューに出ていること

つづりと画像のドラッグは、欄や画像に止める指定があるかどうかを見る。指定がないと、ブラウザは欄のつづりを確認し、画像を持ち出せるように
するので、指定がないことも、破れたものとして数える。

出た画像は、ブラウザの決まりがないと見分けられない。decode() は、画像の場所（src）が入る前に呼ぶと断られ、その画像があとで読めても、
やり直されない。テストの環境は、場所がなくても受け付けるので、ドライバーが本物と同じように断る。画像は、並びが決めたときに読み終わる。
一度読み終わった画像は、行を戻ってきたときなど、次に出すときにはすぐに読み終わる。モデルは、どの画像を読み終わったか（loaded）だけを持つ。

モデルは、出ている一覧がどのビューの、どの文字の結果か（shownFor）を持ち、いまの文字と同じかどうかだけで決める。
実行が失敗したときは、押す前に見えていたものを、そのまま戻す。検索し直しは、そのあとのふつうの検索と同じに扱う。
画面の大きさはテストが決める（1 行 44、一覧 100）。3 行目は、端で切れて見える。時間は、1 つの操作に 150 ミリ秒、待つ操作に 2,830 ミリ秒かかる。
こうすると、理由が出てから 2,980 ミリ秒後と 3,130 ミリ秒後を見ることになり、3 秒ちょうどの前後を見分けられる。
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
  | { t: "wait" | "read" }
  // マウス。n は、見えている行（端で切れている行も含む）のうちの、どれか。still は位置の変わらない動き、drag はボタンを押したままの動き。
  | { t: "move" | "still" | "drag" | "click"; n: number }
  // 一覧を、マウスのホイールで上から n × 40 の所まで送る。
  | { t: "wheel"; n: number }
  | { t: "drop"; n: number }
  | { t: "found" | "unfound" | "removed" | "unremoved" | "previewed"; n: number }
  // プレビューが頼んだ画像のどれかを、ブラウザが読み終わる。
  | { t: "loaded"; n: number };
type History = { view: View; entries: number; ops: Op[] };
type Plain = "down" | "up" | "enter" | "remove" | "tab" | "esc" | "add" | "touch" | "wait" | "read";
type Numbered = "drop" | "found" | "unfound" | "removed" | "unremoved" | "previewed" | "loaded" | "move" | "still" | "drag" | "click" | "wheel";
const plain = (t: Plain): fc.Arbitrary<Op> => fc.record({ t: fc.constant(t) });
const numbered = (t: Numbered): fc.Arbitrary<Op> => fc.record({ t: fc.constant(t), n: fc.nat(3) });
// 「 」は空白だけ、「 z 」はどのビューでも一致しない。
const TEXTS = ["", "a", "b", " ", " z "];
const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: numbered("found") },
  { weight: 4, arbitrary: plain("down") },
  { weight: 3, arbitrary: plain("enter") },
  { weight: 3, arbitrary: plain("remove") },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("type" as const), text: fc.constantFrom(...TEXTS) }) },
  { weight: 3, arbitrary: numbered("previewed") },
  { weight: 2, arbitrary: numbered("removed") },
  { weight: 2, arbitrary: numbered("loaded") },
  { weight: 2, arbitrary: numbered("move") },
  ...[plain("up"), plain("tab"), plain("esc"), plain("add"), plain("touch"), plain("wait"), plain("read"), numbered("drop"), numbered("unfound"), numbered("unremoved"), numbered("still"), numbered("drag"), numbered("click"), numbered("wheel")].map((arbitrary) => ({ weight: 1, arbitrary })),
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
const LAUNCHER_ROWS: Record<string, string[]> = { "": ["l1"], a: ["a1", "a2", "a3"], b: ["b1"], " ": [], " z ": [] };
const numberOf = (id: string) => Number(id.slice(1));
const newData = (count: number) => ({ entries: Array.from({ length: count }, (_, i): Entry => ({ id: `c${i + 1}`, version: 0 })), next: count + 1 });
type Data = ReturnType<typeof newData>;
const search = (data: Data, view: View, text: string) =>
  view === "launcher" ? LAUNCHER_ROWS[text] : data.entries.map((e) => e.id).filter((id) => !text.trim() || (text === "a" ? numberOf(id) % 2 === 1 : text === "b" && numberOf(id) > 2));
const previewOf = (data: Data, id: string) => {
  const entry = data.entries.find((e) => e.id === id);
  return entry ? `${id} の中身 ${entry.version}` : null;
};
const isImage = (id: string) => id.startsWith("c") && numberOf(id) % 4 === 0;
// アイコンの付く行（アプリなど）。
const isApp = (id: string) => id.startsWith("a") && numberOf(id) > 1;
const GUIDE: Record<View, string> = { launcher: "", clipboard: "まだ履歴がありません" };
// 履歴はどれも、画面を開く 58 秒前にコピーしたもの。
const COPIED = 58_000;
const TICK = 150;
const LONG = 2_830;
const took = (op: Op) => (op.t === "wait" ? LONG : TICK);
const ROW = 44;
const HEIGHT = 100;
const lowest = (count: number) => Math.max(0, count * ROW - HEIGHT);
// 一覧を top まで送ったときに、少しでも見えている行。
const inSight = (count: number, top: number) => Array.from({ length: count }, (_, i) => i).filter((i) => (i + 1) * ROW > top && i * ROW < top + HEIGHT);
const READ = 40;
// 実行に失敗する行。
const breaks = (id: string) => numberOf(id) % 3 === 2;
const change = (data: Data, op: Op) => {
  if (op.t === "add") data.entries.unshift({ id: `c${data.next++}`, version: 0 });
  else if (op.t === "touch") for (const e of data.entries) e.version++;
  else if (op.t === "drop" && data.entries.length) data.entries.splice(op.n % data.entries.length, 1);
};
const FAILED = "できませんでした";

// ── モデル ───────────────────────────────────────────────

type Pressed = { row: boolean | null; text: boolean | null; around: boolean };
type Seen = {
  open: boolean; view: View; typed: string; rows: string[]; selected: string | null; flash: string;
  words: string; times: string[]; source: string; listTop: number; preview: string; previewTop: number; pressed: Pressed;
  spelling: boolean; images: Images; picture: string | null;
};
// 行ごとの画像と、プレビューの画像を、ドラッグで持ち出せるか。画像がなければ null。
type Images = { rows: (boolean | null)[]; preview: boolean | null };
// picture は、プレビューに見えている画像。
type Call = ["Run" | "Remove", string];
const STATES = [
  "enter before the result", "enter, then typed on", "enter, then the list changed", "enter on the shown row during a refresh", "moved during a refresh",
  "removed twice", "moved while removing", "removed row's neighbour", "removal ends in another view", "run failed", "remove failed", "old result dropped", "old preview after a change",
  "refused after leaving", "removed again after a refusal", "reopened", "still there while removing",
  "removal ends the reason", "removal leaves a later reason",
  "list changed after a failed run", "removed row came back after a failed run", "removal refused after a failed run",
  "first move ignored", "chosen by the mouse", "still pointer", "dragged over a row", "clicked", "click ends a waiting enter", "mouse on a cut row",
  "typing ends the reason", "closed on a reason", "reopened after closing", "known preview shown", "reason expired", "a later reason outlives the first", "search failed", "nothing matched", "guide shown", "blank text", "rows aged", "chosen after a while", "old rows came back",
  "list moved down", "list moved up", "result brings the row back", "read again in place", "moved after reading", "image shown", "icon shown", "thumbnail shown", "failed run after reading", "failed run on a row out of sight",
  "picture shown", "picture shown again", "loaded out of sight", "failed run on a picture",
] as const;

function simulate(h: History) {
  const states = new Set<string>();
  const data = newData(h.entries);
  const calls: Call[] = [];
  // 開発者向けの記録（console）に残る失敗。
  const errors: string[] = [];
  let open = true;
  let view = h.view;
  let typed = "";
  let rows = search(data, view, "");
  let selected = 0;
  // 出ている一覧が、どの文字の結果か。開いた・切り替えたばかりで、まだ結果が来ていなければ null。
  let shownFor: string | null = "";
  let flash = "";
  let now = 0;
  let flashAt = 0;
  let words = rows.length ? "" : GUIDE[view];
  let foundAt = 0;
  // 一覧とプレビューを、上からどれだけ送ってあるか。
  let listTop = 0;
  let previewTop = 0;
  // 開いてから、行の上でマウスが動いたか。
  let armed = false;
  // 何回目の失敗の理由か。文が同じでも、⌃X を押したときに出ていたものかどうかを見分ける。
  let reason = 0;
  // 結果を待っている ↵。
  let entered = false;
  // 開くか切り替えるたびに進む。消し終わったときに、まだ同じ所にいるかを見る。
  let visit = 0;
  // 実行に失敗してから、まだ結果が届いていない。
  let failedRun = false;
  let lastRun = "";
  type Search = { typed: string; rows: string[] };
  let searches: Search[] = [];
  let latest: Search | null = null;
  const removing: { id: string; visit: number; view: View; reason: number }[] = [];
  const gone = new Set<string>();
  const refused = new Set<string>();
  type Asked = { id: string; content: string | null; memory: Map<string, string> };
  const asked: Asked[] = [];
  let wanted: Asked | null = null;
  let memory = new Map<string, string>();
  // プレビューに出ている行と、その中身。
  let preview: { id: string; text: string } | null = null;
  // プレビューが頼んで、まだ読み終わっていない画像と、読み終わった画像。
  const loading: string[] = [];
  const loaded = new Set<string>();
  // はじめに出ている行の中身は、もう届いている。
  if (view === "clipboard" && rows.length) {
    preview = { id: rows[0], text: previewOf(data, rows[0])! };
    memory.set(rows[0], preview.text);
  }

  const complain = () => {
    if (flash && now - flashAt < 3000 && flashAt < now) states.add("a later reason outlives the first");
    flash = FAILED;
    flashAt = now;
    reason++;
  };
  const show = () => {
    const id = rows[selected];
    wanted = null;
    if (id === undefined || view === "launcher") {
      preview = null;
      return;
    }
    const known = memory.get(id);
    if (preview?.id === id) {
      if (previewTop && known === undefined) states.add("read again in place");
    } else {
      if (previewTop) states.add("moved after reading");
      previewTop = 0;
      preview = { id, text: isImage(id) ? "" : id };
    }
    if (known !== undefined) {
      states.add("known preview shown");
      preview = { id, text: known };
    } else asked.push((wanted = { id, content: previewOf(data, id), memory }));
  };
  // 選んだ行が切れずに見えるところまで、いちばん少なく送る。
  const reveal = () => {
    if (rows[selected] === undefined) return;
    const y = selected * ROW;
    if (y < listTop) {
      states.add("list moved up");
      listTop = y;
    } else if (y + ROW > listTop + HEIGHT) {
      states.add("list moved down");
      listTop = y + ROW - HEIGHT;
    }
  };
  const find = () => {
    if (!open) return;
    searches.push((latest = { typed, rows: search(data, view, typed) }));
  };
  const clear = () => {
    latest = null;
    entered = false;
    shownFor = null;
    rows = [];
    selected = 0;
    words = "";
    // 空の画面を描くと、送ってあった位置はなくなる。
    listTop = previewTop = 0;
    flash = "";
    visit++;
    show();
  };
  const run = () => {
    const id = rows[selected];
    if (id === undefined) return;
    calls.push(["Run", id]);
    if (breaks(id) && previewTop) states.add("failed run after reading");
    if (breaks(id) && view === "clipboard" && loaded.has(preview?.text ?? "")) states.add("failed run on a picture");
    if (breaks(id) && !inSight(rows.length, listTop).includes(selected)) states.add("failed run on a row out of sight");
    const before = { typed, shownFor, rows, selected, visit, listTop, preview, previewTop };
    clear();
    if (!breaks(id)) {
      open = false;
      typed = "";
      return;
    }
    // 失敗したら、見えていたものを、送ってあった位置も含めて、そのまま戻して、検索し直す。
    states.add("run failed");
    if (id.startsWith("c") && now + COPIED >= 60_000 && foundAt + COPIED < 60_000) states.add("old rows came back");
    lastRun = id;
    ({ typed, shownFor, rows, selected, visit, listTop, preview, previewTop } = before);
    show();
    failedRun = true;
    find();
    complain();
  };
  // 打った文字を替えた。
  const retype = (text: string) => {
    if (text === typed) return;
    if (entered) states.add("enter, then typed on");
    if (flash) states.add("typing ends the reason");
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
    if (!ok) errors.push(`Error: ${FAILED}`);
    if (result !== latest) {
      states.add("old result dropped");
      return;
    }
    const before = rows;
    const id = shownFor === result.typed ? before[selected] : undefined;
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
    if (failedRun && gone.has(id!) && id !== rows[selected]) states.add("removed row came back after a failed run");
    failedRun = false;
    shownFor = result.typed;
    latest = null;
    const query = result.typed.trim();
    words = !ok ? `検索できませんでした（${FAILED}）` : rows.length ? "" : query ? `「${query}」に一致するものはありません` : GUIDE[view];
    if (!ok) states.add("search failed");
    else if (words) states.add(query ? "nothing matched" : "guide shown");
    if (result.typed === " ") states.add("blank text");
    if (view === "clipboard" && rows.length && now + COPIED >= 60_000 && foundAt + COPIED < 60_000) states.add("rows aged");
    foundAt = now;
    listTop = Math.min(listTop, lowest(rows.length));
    if (rows[selected] !== undefined && rows[selected] === id && !inSight(before.length, listTop).includes(before.indexOf(id))) states.add("result brings the row back");
    reveal();
    show();
    if (entered) {
      entered = false;
      run();
    }
  };

  // マウスを動かした先の行。
  const under = (n: number) => {
    const sight = inSight(rows.length, listTop);
    return sight.length ? sight[n % sight.length] : -1;
  };
  // マウスで行を選ぶ。一覧は動かさない。
  const point = (at: number) => {
    if (at * ROW < listTop || (at + 1) * ROW > listTop + HEIGHT) states.add("mouse on a cut row");
    selected = at;
    flash = "";
    show();
  };

  const shown = h.ops.map((op): Seen => {
    if (op.t === "add" || op.t === "touch" || op.t === "drop") {
      if (entered && view === "clipboard") states.add("enter, then the list changed");
      if (failedRun && view === "clipboard") states.add("list changed after a failed run");
      if (asked.length) states.add("old preview after a change");
      change(data, op);
      memory = new Map();
      if (view === "clipboard") find();
    } else if (op.t === "found" || op.t === "unfound") arrive(op.n, op.t === "found");
    else if (op.t === "previewed") {
      const [answer] = asked.splice(asked.length ? op.n % asked.length : 0, 1);
      if (answer?.content != null) {
        answer.memory.set(answer.id, answer.content);
        if (answer === wanted) {
          preview = { id: answer.id, text: answer.content };
          if (isImage(answer.id)) states.add("image shown");
        }
      }
    } else if (op.t === "loaded") {
      const [picture] = loading.splice(loading.length ? op.n % loading.length : 0, 1);
      if (picture) {
        if (preview?.text !== picture) states.add("loaded out of sight");
        loaded.add(picture);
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
          errors.push(`Error: ${FAILED}`);
        }
        if (rows[selected] !== answer.id) states.add("moved while removing");
        find();
        if (answer.view !== view) states.add("removal ends in another view");
        if (!ok && answer.visit !== visit) states.add("refused after leaving");
        if (!ok && answer.visit === visit) {
          states.add("remove failed");
          if (answer.id === lastRun) states.add("removal refused after a failed run");
          complain();
        }
      }
    } else if (op.t === "show") {
      if (memory.size) states.add("reopened");
      if (!open) states.add("reopened after closing");
      open = true;
      armed = false;
      memory = new Map();
      start(op.view);
    } else if (!open) {
      // 隠れているあいだは、キーもマウスも届かない。
    } else if (op.t === "wheel") listTop = Math.min(op.n * 40, lowest(rows.length));
    else if (op.t === "read") {
      if (view === "clipboard" && preview?.text.includes("中身") && !isImage(preview.id)) previewTop = READ;
    } else if (op.t === "move" || op.t === "still" || op.t === "drag") {
      const at = under(op.n);
      if (at >= 0) {
        if (!armed) states.add("first move ignored");
        else if (op.t === "still") states.add("still pointer");
        else if (at !== selected && op.t === "drag") states.add("dragged over a row");
        else if (at !== selected) {
          states.add("chosen by the mouse");
          point(at);
        }
        armed = true;
      }
    } else if (op.t === "click") {
      const at = under(op.n);
      if (at >= 0) {
        states.add("clicked");
        if (entered) states.add("click ends a waiting enter");
        point(at);
        run();
      }
    } else if (op.t === "tab") start(view === "launcher" ? "clipboard" : "launcher");
    else if (op.t === "type") retype(op.text);
    else if (op.t === "esc") {
      if (typed) retype("");
      else {
        if (flash) states.add("closed on a reason");
        clear();
        open = false;
      }
    } else if (op.t === "up" || op.t === "down") {
      if (latest && shownFor === latest.typed) states.add("moved during a refresh");
      selected = Math.max(0, Math.min(rows.length - 1, selected + (op.t === "up" ? -1 : 1)));
      flash = "";
      reveal();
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
    now += took(op);
    if (flash && now - flashAt >= 3000) {
      states.add("reason expired");
      flash = "";
    }
    const seen = view === "clipboard" ? preview : null;
    const image = seen?.text && isImage(seen.id) ? seen.text : null;
    const picture = image && loaded.has(image) ? image : null;
    if (picture) states.add(op.t === "loaded" ? "picture shown" : "picture shown again");
    else if (image && !loading.includes(image)) loading.push(image);
    if (rows.some(isApp)) states.add("icon shown");
    if (rows.some(isImage)) states.add("thumbnail shown");
    // 履歴の行だけに、コピーした時刻がある。
    const since = (id?: string) => (!id?.startsWith("c") ? "" : foundAt + COPIED < 60_000 ? "たった今" : "1分前");
    if (since(seen?.id) === "たった今" && now + COPIED >= 60_000 && op.t !== "wait") states.add("chosen after a while");
    return {
      open, view, typed, rows: [...rows], selected: rows[selected] ?? null, flash, words,
      times: rows.map(since), source: since(seen?.id),
      listTop, preview: seen?.text ?? "", previewTop: seen ? previewTop : 0,
      pressed: { row: rows.length ? true : null, text: seen && !isImage(seen.id) ? false : null, around: true },
      spelling: false,
      images: { rows: rows.map((id) => (isApp(id) || isImage(id) ? false : null)), preview: image ? false : null },
      picture,
    };
  });
  return { calls, errors, shown, states: [...states] };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;

async function driver(h: History, observe: Observe) {
  vi.useFakeTimers();
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  // 誰も受け取らなかった失敗も、起きたこととして残す。
  const lost: string[] = [];
  const lose = (reason: unknown) => void lost.push(String(reason));
  const others = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", lose);
  try {
    await operate(h, observe);
    // 受け取られなかった失敗は、いまの処理がひととおり済んでから知らされる。
    vi.useRealTimers();
    await new Promise((resolve) => setImmediate(resolve));
    observe("errors", [...errors.mock.calls.map((args) => args.map(String).join(" ")), ...lost]);
  } catch (reason) {
    // 画面が落ちたことも、起きたこととして残す。
    observe("errors", [String(reason)]);
  } finally {
    vi.useRealTimers();
    await new Promise((resolve) => setImmediate(resolve));
    process.off("unhandledRejection", lose);
    for (const other of others) process.on("unhandledRejection", other);
    errors.mockRestore();
  }
}

async function operate(h: History, observe: Observe) {
  const data = newData(h.entries);
  let opened = Date.now();
  const item = (view: View) => (id: string): Item => ({
    plugin: view === "launcher" ? "calc" : "clipboard", id, title: id,
    ...(view === "clipboard" && { time: new Date(opened - COPIED).toISOString() }), ...(isImage(id) && { thumb: `/thumb/${id}` }), ...(isApp(id) && { icon: `/icon/${id}` }),
  });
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
      const answer = () => (content === null ? fail() : isImage(id) ? { image: content } : { text: content });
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
  // 開かない画面も、法則が見られるように、開くのを待つ条件はつけない。
  const screen = await openScreen(backend, h.view, () => true);
  const list = screen.$("#list")!;
  const body = screen.$("#preview-body")!;
  // happy-dom は大きさを持たないので、一覧の高さと行の高さをここで決める。行が減ると、送れる所まで戻る。
  let top = 0;
  const layout = () => {
    // プレビューも、長い中身が出ていないと、いちばん上に戻る。
    if (!body.textContent?.includes("中身")) body.scrollTop = 0;
    return (top = Math.min(top, lowest(list.children.length)));
  };
  Object.defineProperty(list, "scrollTop", { get: layout, set: (value: number) => (top = Math.max(0, Math.min(value, lowest(list.children.length)))) });
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element, how) {
    const y = [...list.children].indexOf(this) * ROW;
    layout();
    if (typeof how !== "object" || how.block !== "nearest") list.scrollTop = y;
    else if (y < top) list.scrollTop = y;
    else if (y + ROW > top + HEIGHT) list.scrollTop = y + ROW - HEIGHT;
  });
  const prevented = (el: Element | null | undefined) => (el ? !el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })) : null);
  // 持ち出せないのは、止める指定が "false" のときだけ。指定がなければ、ブラウザは画像を持ち出せるようにする。
  const draggable = (img: Element | null | undefined) => (img ? img.getAttribute("draggable") !== "false" : null);
  // 画像の読み込み。本物のブラウザと同じに、decode() は、画像の場所がまだなければ断り、途中で場所が変わっても断る。読み終わったら知らせ、
  // 一度読み終わった画像は、次からはすぐに読み終わる。
  const loading: string[] = [];
  const loaded = new Set<string>();
  const told = new Map<Element, string>();
  let decodes: { img: Element; src: string; resolve: () => void; reject: (reason: unknown) => void }[] = [];
  const refusal = () => new DOMException("The source image cannot be decoded.", "EncodingError");
  const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (this: HTMLImageElement) {
    const src = this.getAttribute("src");
    return src ? new Promise((resolve, reject) => decodes.push({ img: this, src, resolve, reject })) : Promise.reject(refusal());
  });
  const browse = () => {
    const img = body.querySelector("img");
    const src = img?.getAttribute("src");
    if (img && src && !loaded.has(src) && !loading.includes(src)) loading.push(src);
    if (img && src && loaded.has(src) && told.get(img) !== src) {
      told.set(img, src);
      img.dispatchEvent(new Event("load"));
    }
    decodes = decodes.filter((d) => {
      if (d.img.getAttribute("src") !== d.src) d.reject(refusal());
      else if (loaded.has(d.src)) d.resolve();
      else return true;
    });
  };
  // マウスの位置。動くたびに変わる。
  let spot = 0;
  const isOpen = () => !backend.argsOf("Hide").some(([token]) => token === screen.token());
  try {
    holding = true;
    opened = Date.now();
    backend.forget();
    for (const [i, op] of h.ops.entries()) {
      if (op.t === "add" || op.t === "touch" || op.t === "drop") {
        change(data, op);
        backend.emit("changed", "clipboard");
      } else if (op.t === "found" || op.t === "unfound") give(searches, op.n, op.t === "found");
      else if (op.t === "previewed") give(previews, op.n);
      else if (op.t === "loaded") {
        for (const src of loading.splice(loading.length ? op.n % loading.length : 0, 1)) loaded.add(src);
      } else if (op.t === "removed" || op.t === "unremoved") give(removals, op.n, op.t === "removed");
      else if (op.t === "show") screen.show(op.view);
      else if (!isOpen()) {
        // 隠れているあいだは、キーもマウスも届かない。
      } else if (op.t === "wheel") list.scrollTop = op.n * 40;
      else if (op.t === "read") {
        if (screen.mode() === "clipboard" && screen.$("#preview-body pre")?.textContent?.includes("中身")) body.scrollTop = READ;
      } else if (op.t === "move" || op.t === "still" || op.t === "drag" || op.t === "click") {
        const sight = inSight(list.children.length, list.scrollTop);
        const row = list.children[sight[op.n % sight.length]];
        if (row && op.t === "click") screen.click(row);
        else if (row) {
          if (op.t !== "still") spot++;
          row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, screenX: 5, screenY: spot, buttons: op.t === "drag" ? 1 : 0 }));
        }
      } else if (op.t === "type") {
        if (screen.input().value !== op.text) screen.type(op.text);
      } else if (op.t === "remove") screen.key("x", { ctrlKey: true });
      else if (op.t !== "wait") screen.key({ down: "ArrowDown", up: "ArrowUp", enter: "Enter", tab: "Tab", esc: "Escape" }[op.t]);
      // 閉じるときは、空の画面が描き終わるのを待つので、そのあいだに一度描く。
      await vi.advanceTimersByTimeAsync(10);
      layout();
      await vi.advanceTimersByTimeAsync(took(op) - 30);
      browse();
      await vi.advanceTimersByTimeAsync(20);
      layout();
      const view = screen.mode() as View;
      const flash = screen.hints();
      const image = view === "clipboard" ? body.querySelector("img") : null;
      observe(`op ${i + 1}`, {
        open: isOpen(),
        view,
        typed: screen.input().value,
        rows: screen.titles(),
        selected: screen.titles()[screen.selected()] ?? null,
        flash: flash.includes("esc") ? "" : flash,
        words: screen.text("#empty"),
        times: screen.rows().map((row) => row.querySelector("time")?.textContent ?? ""),
        source: view === "clipboard" ? screen.text("#meta-source") : "",
        listTop: list.scrollTop,
        preview: view === "clipboard" ? (screen.$("#preview-body img")?.getAttribute("src") ?? screen.text("#preview-body")) : "",
        previewTop: view === "clipboard" && body.children.length ? body.scrollTop : 0,
        pressed: { row: prevented(screen.rows()[0]), text: view === "clipboard" ? prevented(body.querySelector("pre")) : null, around: prevented(body) },
        spelling: screen.input().getAttribute("spellcheck") !== "false",
        images: { rows: screen.rows().map((row) => draggable(row.querySelector("img"))), preview: draggable(image) },
        picture: image && !image.hidden ? image.getAttribute("src") : null,
      });
    }
    observe("calls", backend.calls.filter((c) => c.method === "Run" || c.method === "Remove").map((c) => [c.method, c.args[1]]));
  } finally {
    scroll.mockRestore();
    decode.mockRestore();
    screen.dispose();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const pick = (seen: unknown, ...keys: (keyof Seen)[]) => Object.fromEntries(keys.map((k) => [k, (seen as Seen | undefined)?.[k]]));
const corrupt = (checkpoint: string, alter: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: alter(o.value) } : o));
const constructed = (name: string, enters: string[], view: View, entries: number, prefix: Op[]) => ({
  name,
  enters,
  build: (g: History): History => ({ view, entries, ops: [...prefix, ...g.ops].slice(0, MAX_OPS) }),
});
const key = (t: Plain): Op => ({ t });
const reply = (t: Numbered, n = 0): Op => ({ t, n });
const type = (text: string): Op => ({ t: "type", text });
const mouse = (t: "move" | "still" | "drag" | "click" | "wheel", n = 0): Op => ({ t, n });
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
  constructed("a run refused", ["run failed", "icon shown"], "launcher", 0, [type("a"), reply("found"), key("down"), key("enter"), reply("found")]),
  constructed("an old preview", ["old preview after a change"], "clipboard", 3, [key("down"), key("touch"), reply("found"), reply("previewed", 1), reply("previewed"), key("up"), key("down")]),
  constructed("changed in another view", ["old preview after a change"], "clipboard", 3, [key("down"), key("tab"), key("touch"), key("tab"), reply("found", 1), reply("previewed")]),
  constructed("a run refused, then a new copy", ["list changed after a failed run"], "clipboard", 3, [key("down"), key("enter"), key("add"), reply("found", 1), reply("found")]),
  constructed("a run refused while another row goes", ["run failed"], "clipboard", 3, [key("down"), key("down"), key("remove"), key("up"), key("enter"), reply("removed"), reply("found", 1)]),
  constructed("a run refused on a row being removed", ["removed row came back after a failed run"], "clipboard", 4, [key("down"), key("remove"), key("enter"), reply("removed"), reply("found", 1)]),
  constructed("a removal refused after a refused run", ["removal refused after a failed run"], "clipboard", 4, [key("down"), key("remove"), key("enter"), key("up"), reply("unremoved")]),
  constructed("the mouse chooses", ["first move ignored", "chosen by the mouse", "still pointer"], "clipboard", 4, [mouse("move", 1), mouse("still", 0), mouse("move", 1), mouse("move", 1), mouse("still", 0)]),
  constructed("the mouse after reopening", ["first move ignored"], "clipboard", 4, [mouse("move", 1), { t: "show", view: "clipboard" }, reply("found"), mouse("move", 1), mouse("move", 1)]),
  constructed("dragged over the list", ["dragged over a row"], "clipboard", 4, [mouse("move"), mouse("drag", 1), mouse("still", 1), mouse("move", 1)]),
  constructed("the mouse on a cut row", ["mouse on a cut row"], "clipboard", 5, [mouse("move"), mouse("move", 2), mouse("wheel", 1), mouse("move", 0)]),
  constructed("the mouse ends the reason", ["remove failed", "chosen by the mouse"], "clipboard", 4, [mouse("move"), key("remove"), reply("unremoved"), mouse("move"), mouse("move", 1)]),
  constructed("clicked", ["clicked"], "clipboard", 4, [mouse("click", 2)]),
  constructed("a click refused", ["clicked", "run failed"], "clipboard", 4, [mouse("click", 1), reply("found")]),
  constructed("clicked while enter waits", ["click ends a waiting enter"], "launcher", 3, [type("a"), key("enter"), mouse("click"), reply("found")]),
  constructed("typed after a refusal", ["typing ends the reason"], "clipboard", 4, [key("remove"), reply("unremoved"), type("a"), reply("found")]),
  constructed("closed after a refusal", ["closed on a reason"], "clipboard", 4, [key("remove"), reply("unremoved"), key("esc")]),
  constructed("closed and reopened", ["reopened after closing"], "clipboard", 4, [key("esc"), { t: "show", view: "clipboard" }, reply("found"), reply("previewed")]),
  constructed("back on a known row", ["known preview shown"], "clipboard", 4, [key("down"), reply("previewed"), key("up"), key("down"), key("down"), reply("previewed")]),
  constructed("a reason expires", ["reason expired"], "clipboard", 4, [key("down"), key("remove"), reply("unremoved"), key("wait"), key("touch")]),
  constructed("a run's reason expires", ["reason expired"], "clipboard", 4, [key("down"), key("enter"), key("wait"), key("touch")]),
  constructed("a second reason", ["a later reason outlives the first"], "clipboard", 4, [key("remove"), key("down"), key("remove"), reply("unremoved"), key("wait"), reply("unremoved")]),
  constructed("a reason after a cleared one", ["remove failed"], "clipboard", 4, [key("remove"), key("down"), key("remove"), reply("unremoved"), key("up"), reply("unremoved"), key("wait")]),
  constructed("a search fails", ["search failed"], "clipboard", 4, [type("a"), reply("unfound"), type("b"), reply("found")]),
  constructed("nothing in the launcher", ["nothing matched", "blank text"], "launcher", 0, [type(" z "), reply("found"), type(" "), reply("found"), type("a"), reply("found")]),
  constructed("an empty history", ["guide shown", "nothing matched"], "clipboard", 0, [type(" "), reply("found"), type(" z "), reply("found"), key("add"), reply("found"), key("esc"), reply("found")]),
  constructed("closed on a guide", ["guide shown"], "clipboard", 0, [key("touch"), reply("found"), key("esc")]),
  constructed("rows age", ["rows aged"], "clipboard", 3, [key("wait"), key("touch"), reply("found")]),
  constructed("a run refused after a while", ["old rows came back"], "clipboard", 3, [key("wait"), key("down"), key("enter")]),
  constructed("down and up the list", ["list moved down", "list moved up"], "clipboard", 5, [...Array<Op>(4).fill(key("down")), ...Array<Op>(4).fill(key("up"))]),
  constructed("scrolled away, then a change", ["result brings the row back"], "clipboard", 5, [mouse("wheel", 3), key("touch"), reply("found")]),
  constructed("switched while scrolled", ["list moved down"], "clipboard", 5, [...Array<Op>(4).fill(key("down")), key("tab"), key("tab"), reply("found", 1)]),
  constructed("reading while the list changes", ["read again in place"], "clipboard", 3, [key("read"), key("add"), reply("found"), reply("previewed")]),
  constructed("moved after reading", ["moved after reading"], "clipboard", 3, [key("down"), reply("previewed"), key("read"), key("up"), key("read"), key("down")]),
  constructed("a run refused after reading", ["failed run after reading"], "clipboard", 3, [key("down"), reply("previewed"), key("read"), key("enter"), reply("found")]),
  constructed("a run refused before the preview", ["run failed"], "clipboard", 3, [key("down"), key("enter"), reply("previewed", 1)]),
  constructed("a run refused on a scrolled list", ["run failed"], "clipboard", 5, [...Array<Op>(4).fill(key("down")), ...Array<Op>(3).fill(key("up")), mouse("wheel", 1), key("enter"), reply("found")]),
  constructed("a run refused on a row out of sight", ["failed run on a row out of sight"], "clipboard", 5, [key("down"), mouse("wheel", 3), key("enter"), reply("found")]),
  constructed("an image", ["image shown", "thumbnail shown"], "clipboard", 5, [...Array<Op>(3).fill(key("down")), reply("previewed", 2), key("down"), key("up")]),
  constructed("an image loads", ["picture shown", "picture shown again"], "clipboard", 5, [...Array<Op>(3).fill(key("down")), reply("previewed", 2), reply("loaded"), key("down"), key("up")]),
  constructed("an image loads out of sight", ["loaded out of sight", "picture shown again"], "clipboard", 5, [...Array<Op>(3).fill(key("down")), reply("previewed", 2), key("down"), reply("loaded"), key("up")]),
  constructed("an image changes", ["picture shown"], "clipboard", 4, [...Array<Op>(3).fill(key("down")), reply("previewed", 2), reply("loaded"), key("touch"), reply("found"), reply("previewed", 2), reply("loaded")]),
  constructed("an image changes while loading", ["picture shown"], "clipboard", 4, [...Array<Op>(3).fill(key("down")), reply("previewed", 2), key("touch"), reply("found"), reply("previewed", 2), reply("loaded", 1)]),
  constructed("a run refused on an image", ["failed run on a picture"], "clipboard", 5, [...Array<Op>(3).fill(key("add")), reply("found", 2), ...Array<Op>(3).fill(key("up")), reply("previewed", 3), reply("loaded"), key("enter"), reply("found", 2)]),
  constructed("moved after a while", ["chosen after a while"], "clipboard", 3, [key("wait"), key("down"), reply("previewed", 1), key("up")]),
];
const states = [...new Set(LIST.flatMap((c) => c.enters))];
const AUTHORITY =
  "app.test.tsx「↵ は、進行中の検索の結果を待ってから実行する」「あとから届いた古い検索の返事は出さない」「出しているビューなら、選んでいる行を保ったまま検索し直し、プレビューも取り直す」「選んでいた行がなくなったら、先頭を選ぶ」「⌃X で選んでいる行を消し、隣の行を選ぶ」「最後の行を消したら、その前の行を選ぶ」「行を残し、選んでいた行のまま、理由を出す」「失敗したら隠さず、打った文字と選んでいた行を戻して、理由を出す。行を動かすと理由は消える」「一度出した行のプレビューは取り直さない。開き直したら取り直す」「行を移ったあとに届いた前の行の返事は出さない」";
const DECISION = "Decision by togana (GitHub togana), 2026-12-25: ";
const LIMITS =
  "検索の結果は、頼まれたときのものとする。実行はすぐに終わる。設定画面へ移ること、入力の変換中は扱わない。一覧と行の高さは、テストが決めた数を使う。検索欄の入力が外れるかどうかは、押したときの既定の動きを画面が止めたかどうかで見る。";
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
      "↵ が実行するのは、いま打ってある文字の結果のうち、選んでいる行だけ。その結果がもう出ていれば、すぐに、見えている行を実行する。まだなら、結果が届いたときにその先頭を実行する（途中で一覧が変わって検索し直しても、届くまで待つ）。待つあいだに、文字を替えるか、ビューを替えるか、閉じるか、開き直したら、実行しない。行をクリックすると、打った文字の結果を待っているあいだでも、見えているその行をすぐに実行し、待っていた ↵ はやめる。⌃X が消すのは、見えている一覧で選んでいる行だけ。消し終わる前にもう一度押しても、次の行は消さない。",
    authority: `${AUTHORITY}「行をクリックすると、その行を実行する」; ${DECISION}待っているあいだのクリックは、見えている行を実行し、待っていた ↵ はやめる`,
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
  owns: ["src/features/launcher/create-launcher.ts#createLauncher", "src/features/launcher/result-list.tsx#ResultList"],
  law: {
    statement:
      "一覧に出るのは、いちばんあとに頼んだ検索の結果だけ。文字かビューを替えたか、開いたあとの結果では、先頭を選ぶ。同じ文字のまま検索し直したときは、結果が届いたときに選んでいる行のまま。その行がなくなっていれば先頭を、⌃X で消した行なら、下の、なければ上の、いちばん近い残っている行を選ぶ。実行に失敗すると、打った文字と一覧と選んでいた行がすぐに戻る。マウスを動かすと、その下の行を選ぶ。ただし、開いてから行の上ではじめて動いた 1 回と、位置の変わらない動きと、ボタンを押しているあいだの動きでは、選ばない。実行か削除に失敗した理由は、↑↓ を押すか、マウスでほかの行へ移るか、文字かビューを替えるか、閉じるか、理由が出ているときに押した ⌃X で消し終わるか、3 秒たつまで出ている。先に押した ⌃X があとから消し終わっても、理由は残る。検索と削除の失敗は、開発者向けの記録にも残す。",
    authority: `${AUTHORITY}; 保守する人の決定（2026-12-23）「次の ⌃X で消せたら、前の失敗の文も消す」; app.test.tsx「マウスは、開いた直後の1回を除いて、動いた先の行を選ぶ」「失敗の理由は3秒で消える」「検索が失敗したら、一致なしとは別の文言で理由を出す」; ${DECISION}マウスのボタンを押しているあいだの動きでは、行を選ばない`,
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    const lost = differs("errors", "kept row", valueAt(trace, "errors"), expected.errors, "画面の処理が落ちたか、失敗が記録に残らなかった");
    if (lost) return lost;
    const part = (v: unknown) => pick(v, "open", "view", "typed", "rows", "selected", "flash");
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
    { name: "実行に失敗したあとの知らせで、先頭に飛ぶ", law: "kept row", history: { constructed: "a run refused, then a new copy" }, corrupt: corrupt("op 4", (v) => ({ ...v, selected: "c4" })) },
    { name: "ドラッグの途中で、行が替わる", law: "kept row", history: { constructed: "dragged over the list" }, corrupt: corrupt("op 2", (v) => ({ ...v, selected: "c2" })) },
    { name: "3 秒たつ前に、理由が消える", law: "kept row", history: { constructed: "a reason expires" }, corrupt: corrupt("op 4", (v) => ({ ...v, flash: "" })) },
    { name: "3 秒たっても、理由が残る", law: "kept row", history: { constructed: "a reason expires" }, corrupt: corrupt("op 5", (v) => ({ ...v, flash: FAILED })) },
    { name: "先に押した ⌃X が消し終わると、あとの失敗の理由が消える", law: "kept row", history: { constructed: "a later removal refused first" }, corrupt: corrupt("op 5", (v) => ({ ...v, flash: "" })) },
  ],
});

oracleProperty({
  ...shared,
  id: "fresh preview",
  owns: ["src/features/launcher/create-launcher.ts#createLauncher"],
  law: {
    statement:
      "履歴のプレビューに出るのは、選んでいる行の中身だけ。別の行へ移ったら、いちばん上から出し、中身が届くまでは、文字の行なら題を出し、画像の行なら何も出さない。同じ行のまま取り直すあいだは、前の中身を出したままにして、読んでいた位置も動かさない。履歴が変わったと知らされる前に頼んだ中身は、そのあとに届いても、覚えておいて出すことはない（ほかのビューを出しているあいだの知らせでも同じ）。プレビューの文字は、マウスで選べる。ほかの所をマウスで押しても、検索欄の入力は外れない。",
    authority: `${AUTHORITY}; create-panel.ts の説明「同じ行でも中身（コピー元のアプリなど）が変わっていることがあるので、プレビューは取り直す」; app.test.tsx「画像の行は、返事が来るまで何も出さず、来たら画像を出す」「行をマウスで押しても、検索欄から入力は外れない」; コミット cd483bc「クリップボード履歴のプレビューの文字を選択してコピーできるようにする」; ${DECISION}同じ行のまま取り直すあいだは、前の中身と読んでいた位置を残す`,
    limits: `${LIMITS} 頼んで届くまでのあいだに知らせが来たときは、取り直した中身が届くまで、前の中身が出ることがある。`,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    const part = (v: unknown) => pick(v, "preview", "previewTop", "pressed");
    for (const [i, want] of expected.shown.entries()) {
      const verdict = differs(`op ${i + 1}`, "fresh preview", part(valueAt(trace, `op ${i + 1}`)), part(want), "選んでいる行の、いまの中身ではないか、読んでいた位置が動いた");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "知らせの前の中身を、覚えていて出す", law: "fresh preview", history: { constructed: "an old preview" }, corrupt: corrupt("op 7", (v) => ({ ...v, preview: "c2 の中身 0" })) },
    { name: "知らせのたびに、いちばん上に戻る", law: "fresh preview", history: { constructed: "reading while the list changes" }, corrupt: corrupt("op 3", (v) => ({ ...v, previewTop: 0 })) },
    { name: "別の行へ移っても、前の行の位置のまま", law: "fresh preview", history: { constructed: "moved after reading" }, corrupt: corrupt("op 4", (v) => ({ ...v, previewTop: READ })) },
    { name: "プレビューの文字を、マウスで選べない", law: "fresh preview", history: { constructed: "reading while the list changes" }, corrupt: corrupt("op 1", (v) => ({ ...v, pressed: { ...v.pressed, text: true } })) },
  ],
});

oracleProperty({
  ...shared,
  id: "seen row",
  owns: ["src/features/launcher/create-launcher.ts#createLauncher"],
  law: {
    statement:
      "↑↓ で選んだ行と、検索の結果で選んだ行は、一覧の中に、切れずに見える。もう見えていれば一覧は動かさず、見えていなければ、見えるところまで、いちばん少なく送る。マウスで選んだときは、端で切れている行でも、一覧を動かさない。",
    authority: `${DECISION}選んだ行が見えるところまで、一覧を送る。マウスで選んだときは送らない`,
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    for (const [i, want] of expected.shown.entries()) {
      const verdict = differs(`op ${i + 1}`, "seen row", pick(valueAt(trace, `op ${i + 1}`), "listTop"), pick(want, "listTop"), "選んだ行が見えていないか、一覧が要らないところで動いた");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "選んだ行を、いつも一覧の先頭まで送る", law: "seen row", history: { constructed: "down and up the list" }, corrupt: corrupt("op 2", (v) => ({ ...v, listTop: 2 * ROW })) },
    { name: "マウスで選んでも、切れている行を見えるところへ送る", law: "seen row", history: { constructed: "the mouse on a cut row" }, corrupt: corrupt("op 2", (v) => ({ ...v, listTop: 3 * ROW - HEIGHT })) },
  ],
});

oracleProperty({
  ...shared,
  id: "result words",
  owns: ["src/features/launcher/create-launcher.ts#createLauncher", "src/features/launcher/result-list.tsx#ResultList", "src/features/launcher/result-list.tsx#EmptyMessage", "src/features/launcher/preview.tsx#Preview"],
  law: {
    statement:
      "行がないときは、その理由を言葉で出す。検索に失敗したら、失敗したことと、その理由。文字を打ってあれば、その文字（前後の空白は除く）に一致するものがないこと。空白のほかに何も打っていなければ、そのビューの案内（案内のないビューでは、何も出さない）。行があるときと、閉じているあいだは、何も出さない。行の「3分前」も、プレビューの下の「3分前」も、その一覧の結果が届いた時刻から数える。言葉も「3分前」も、次の結果が届くまで変わらない。",
    authority:
      "app.test.tsx「一致しないときは、打った文字を前後の空白なしで伝える」「何も打っていないときは、ビューごとの案内を出す。案内のないビューは何も出さない」「検索が失敗したら、一致なしとは別の文言で理由を出す」「文字を打っていないときの検索が失敗しても、「まだありません」とは出さない」「失敗のあとの検索が通れば、結果を出す」「行には、アイコン・サムネイル・記号のどれかと、題・副題・検索した時点からの経過を出す」; Decision by togana (GitHub togana), 2026-12-27: プレビューの「3分前」も、行と同じに、結果が届いた時刻から数える",
    limits: LIMITS,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    const part = (v: unknown) => pick(v, "words", "times", "source");
    for (const [i, want] of expected.shown.entries()) {
      const verdict = differs(`op ${i + 1}`, "result words", part(valueAt(trace, `op ${i + 1}`)), part(want), "出ている結果の言葉か、時刻ではない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "検索に失敗したのに、履歴がないと伝える", law: "result words", history: { constructed: "a search fails" }, corrupt: corrupt("op 2", (v) => ({ ...v, words: GUIDE.clipboard })) },
    { name: "検索し直しても、「3分前」が古いまま", law: "result words", history: { constructed: "rows age" }, corrupt: corrupt("op 3", (v) => ({ ...v, times: v.times.map(() => "たった今") })) },
    { name: "プレビューだけ、行を選んだ時刻から数える", law: "result words", history: { constructed: "moved after a while" }, corrupt: corrupt("op 2", (v) => ({ ...v, source: "1分前" })) },
  ],
});

oracleProperty({
  ...shared,
  id: "plain query",
  owns: ["src/app/header.tsx#Header"],
  law: {
    statement: "どんな文字を打っても、検索の欄はつづりを確認しない。",
    authority: "Decision by togana (GitHub togana), 2026-12-26: どんな文字を打っても、検索の欄はつづりを確認しない",
    limits: `${LIMITS} つづりは、欄の指定（spellcheck）を見る。赤い線が出るかは、ブラウザが決める。`,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    for (const [i, want] of expected.shown.entries()) {
      const verdict = differs(`op ${i + 1}`, "plain query", pick(valueAt(trace, `op ${i + 1}`), "spelling"), pick(want, "spelling"), "検索の欄が、つづりを確認する");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [{ name: "文字を打つと、つづりを確認する", law: "plain query", history: { constructed: "typed after a refusal" }, corrupt: corrupt("op 3", (v) => ({ ...v, spelling: true })) }],
});

oracleProperty({
  ...shared,
  id: "held images",
  owns: ["src/features/launcher/result-list.tsx#RowImage", "src/features/launcher/preview.tsx#PreviewImage"],
  law: {
    statement: "どんな結果やプレビューが出ていても、その画像はブラウザのドラッグで持ち出せない。",
    authority: "Decision by togana (GitHub togana), 2026-12-26: どんな結果やプレビューが出ていても、その画像はブラウザのドラッグで持ち出せない",
    limits: `${LIMITS} ドラッグは、画像の指定（draggable）を見る。読めなかった画像は扱わない。`,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    for (const [i, want] of expected.shown.entries()) {
      const verdict = differs(`op ${i + 1}`, "held images", pick(valueAt(trace, `op ${i + 1}`), "images"), pick(want, "images"), "画像を、ドラッグで持ち出せるか、出るはずの画像が出ていない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "一覧のアイコンを、ドラッグで持ち出せる", law: "held images", history: { constructed: "a run refused" }, corrupt: corrupt("op 2", (v) => ({ ...v, images: { ...v.images, rows: [null, true, false] } })) },
    { name: "一覧のサムネイルを、ドラッグで持ち出せる", law: "held images", history: { constructed: "an image" }, corrupt: corrupt("op 1", (v) => ({ ...v, images: { ...v.images, rows: [null, null, null, true, null] } })) },
    { name: "プレビューの画像を、ドラッグで持ち出せる", law: "held images", history: { constructed: "an image" }, corrupt: corrupt("op 4", (v) => ({ ...v, images: { ...v.images, preview: true } })) },
  ],
});

oracleProperty({
  ...shared,
  id: "shown image",
  owns: ["src/features/launcher/preview.tsx#PreviewImage"],
  law: {
    statement: "履歴で画像の行を選び、その画像を読み込めたら、プレビューに出る。",
    authority: "Decision by togana (GitHub togana), 2026-12-26: 履歴で画像の行を選び、その画像を読み込めたら、プレビューに出る",
    limits: `${LIMITS} 出ているかは、画像が隠れていない（hidden でない）ことで見る。読み終わる前に何が見えるかと、読めなかった画像は、launcher-items.oracle.test.tsx が見る。`,
  },
  histories: histories(),
  check: (_h, trace, expected) => {
    for (const [i, want] of expected.shown.entries()) {
      if (!want.picture) continue;
      const verdict = differs(`op ${i + 1}`, "shown image", pick(valueAt(trace, `op ${i + 1}`), "picture"), pick(want, "picture"), "読み込めた画像が、プレビューに出ていない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "画像を読み終わっても、隠れたまま", law: "shown image", history: { constructed: "an image loads" }, corrupt: corrupt("op 5", (v) => ({ ...v, picture: null })) },
    { name: "行を戻ってくると、読み終わっている画像が隠れたまま", law: "shown image", history: { constructed: "an image loads" }, corrupt: corrupt("op 7", (v) => ({ ...v, picture: null })) },
  ],
});
