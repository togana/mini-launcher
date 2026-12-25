import { createMemo, createSignal, flush } from "solid-js";
import { api, errorText, type OptionResult, type SettingsView, type View } from "../../api/wails";
import type { HintSpec } from "../../ui/hints";
import { createPointer, rowStep } from "../../ui/input";
import { INPUT_SOURCE_CODES, keyName, MODIFIER_KEYS, modifiers } from "./keys";
import { buildRows, neighbour, type ChoiceRow, type Row } from "./rows";

const NOTE_SHORTCUT =
  "ほかのアプリや macOS が使っているキーと重なると、うまく動かないことがあります。\n" +
  "既定の ⌃Space は macOS の入力ソースの切り替えと、⌘Space は Spotlight と重なります。\n" +
  "使うときは、先にシステム設定でそちらのショートカットをオフにしてください。";
const NOTE_RECORDING = "割り当てたいキーを押してください。⌘ ⌃ ⌥ のいずれかと、英数字・Space・F1〜F20 を組み合わせます。";

// 記録の1回ぶん。取り消して同じ行で記録し直したら、別のものになる。
type Take = { id: string };
type Pending = { id: string; value: number; warning: string };

// 行の中で押された場所。値の前後のボタン、「消して変更」のボタン、それ以外。
export type RowPart = "row" | "less" | "more" | "confirm";

export type SettingsController = ReturnType<typeof createSettings>;

export function createSettings(views: () => View[]) {
  const [view, setView] = createSignal<SettingsView | null>(null);
  const [selected, setSelected] = createSignal(0);
  const [take, setTake] = createSignal<Take | null>(null);
  const [held, setHeld] = createSignal<string[]>([]);
  const [pending, setPending] = createSignal<Pending | null>(null);
  const [notice, setNotice] = createSignal("");

  const recording = () => take()?.id ?? null;

  // 開いている1回ぶん。開くたびに別のものになり、閉じているあいだは null。
  let session: object | null = null;
  // 警告を見せているあいだに届いて、まだ読み直していない知らせがあるか。
  let missed = false;
  // Go への頼みは、前の返事を待って1つずつ送る。待つ間に行や警告が変わることがあるので、
  // 何への操作かは、押したとき（enqueue の前）に決めておく。
  let queue: Promise<void> = Promise.resolve();
  const pointer = createPointer();

  const rows = createMemo(() => buildRows(view(), views()));
  const index = createMemo(() => Math.max(0, Math.min(selected(), rows().length - 1)));
  const current = () => rows()[index()];

  const note = createMemo(() => {
    const row = current();
    if (recording()) {
      const text = notice() ? `${notice()}\n別のキーを押すか、esc で取り消してください。` : NOTE_RECORDING;
      return { text, warn: notice() !== "" };
    }
    if (pending()) return { text: pending()!.warning, warn: true };
    if (notice()) return { text: notice(), warn: true };
    if (!row) return { text: "", warn: false };
    if (row.kind === "shortcut") return { text: NOTE_SHORTCUT, warn: false };
    return { text: row.note ?? "", warn: false };
  });

  const hints = createMemo(() => {
    const row = current();
    const list: HintSpec[] = [];
    let escape = "閉じる";
    if (recording()) {
      escape = "取り消し";
    } else if (pending()) {
      list.push({ kbd: "↵", label: "消して変更" });
      escape = "取り消し";
    } else if (row) {
      list.push(row.kind === "shortcut" ? { kbd: "↵", label: "キーを変更" } : { kbd: "← →", label: "変更" });
      if (!row.isDefault) list.push({ kbd: "⌫", label: "既定に戻す" });
      if (views().length > 0) list.push({ kbd: "⇥", label: views()[0].name });
    }
    return { list, escape };
  });

  // 前の返事が来てから動かす。閉じても、必ず動かす。
  function always(task: () => Promise<void> | void) {
    queue = queue.then(task).catch((err) => console.error(err));
  }

  // 前の返事を待つあいだに閉じたら、開き直していても、もう動かさない。
  function enqueue(task: () => Promise<void> | void) {
    const mine = session;
    always(() => (mine === session ? task() : undefined));
  }

  // 利用者が頼んだ変更。前に断られた理由は、もう出さない。
  function change(task: () => Promise<void> | void) {
    setNotice("");
    enqueue(task);
  }

  async function reload() {
    const mine = session;
    missed = false;
    const next = await api.settings();
    if (mine !== session) return;
    setView(next);
    flush();
  }

  function close() {
    if (recording()) stopRecording();
    session = null;
    setView(null);
    setSelected(0);
    setPending(null);
    setNotice("");
    pointer.reset();
    flush();
  }

  // 呼ぶ前に、必ず close で空にしてある（create-panel.ts の showMode）。
  function open() {
    session = {};
    enqueue(reload);
  }

  // 確かめている途中で中身を動かさないよう、警告を見せているあいだは、消えるまで待つ。
  function refresh() {
    if (session) enqueue(() => (pending() ? void (missed = true) : reload()));
  }

  function dismiss() {
    setPending(null);
    if (missed) refresh();
  }

  function select(i: number) {
    const next = Math.max(0, Math.min(i, rows().length - 1));
    if (next === index()) return;
    setSelected(next);
    dismiss();
    setNotice("");
    flush();
  }

  function startRecording(row: Row) {
    setTake({ id: row.id });
    setHeld([]);
    setNotice("");
    flush();
    enqueue(() => api.suspendShortcuts());
  }

  function stopRecording() {
    setTake(null);
    setNotice("");
    // 止めたショートカットは、待つあいだに閉じても、必ず戻す。
    always(() => api.resumeShortcuts());
    refresh();
  }

  function record(event: KeyboardEvent) {
    if (event.repeat) return;
    const mods = modifiers(event);
    if (MODIFIER_KEYS.has(event.key)) {
      setHeld(mods.symbols);
      return;
    }
    if (event.key === "Escape" && mods.names.length === 0) {
      stopRecording();
      return;
    }
    if (INPUT_SOURCE_CODES.has(event.code)) return;
    const accelerator = [...mods.names, keyName(event) ?? (event.code || event.key)].join("+");
    const mine = take()!;
    enqueue(async () => {
      if (take() !== mine) return;
      try {
        await api.setShortcut(mine.id, accelerator);
      } catch (err) {
        if (take() !== mine) return;
        setNotice(errorText(err));
        setHeld([]);
        flush();
        return;
      }
      if (take() === mine) stopRecording();
    });
  }

  async function setChoice(row: ChoiceRow, value: number, confirmed: boolean) {
    const mine = session;
    if (value === row.value) {
      dismiss();
      flush();
      return;
    }
    let result: OptionResult | undefined;
    let failure = "";
    try {
      result = await api.setOption(row.plugin, row.option, value, confirmed);
    } catch (err) {
      failure = errorText(err);
    }
    if (mine !== session) return;
    if (result && !result.applied) {
      if (current().id === row.id) setPending({ id: row.id, value, warning: result.warning });
      flush();
      return;
    }
    setPending(null);
    if (failure) setNotice(failure);
    await reload();
  }

  // 押したときの行の、いまの値。
  const latest = (id?: string) => rows().find((row) => row.id === id);

  function step(direction: number) {
    const id = current()?.id;
    change(async () => {
      const row = latest(id);
      if (row?.kind !== "choice") return;
      const p = pending();
      const from = p?.id === row.id ? p.value : row.value;
      const to = neighbour(row, from, direction);
      if (to !== undefined) await setChoice(row, to, false);
    });
  }

  function confirmPending() {
    const shown = pending();
    change(async () => {
      // 押したときに見えていた警告でなければ、確かめたことにしない。
      if (!shown || pending() !== shown) return;
      const row = latest(shown.id);
      if (row?.kind === "choice") await setChoice(row, shown.value, true);
    });
  }

  function resetSelected() {
    const id = current()?.id;
    change(async () => {
      const mine = session;
      const row = latest(id);
      if (!row || row.isDefault) return;
      if (row.kind === "choice") {
        await setChoice(row, row.default, false);
        return;
      }
      let failure = "";
      try {
        await api.resetShortcut(row.id);
      } catch (err) {
        failure = errorText(err);
      }
      if (mine !== session) return;
      setPending(null);
      if (failure) setNotice(failure);
      await reload();
    });
  }

  function keydown(event: KeyboardEvent) {
    if (recording()) {
      record(event);
      return true;
    }
    if (!view()) return false;

    const { key } = event;
    const move = rowStep(event);
    const row = current();
    if (move) select(index() + move);
    else if (key === "ArrowLeft") step(-1);
    else if (key === "ArrowRight") step(1);
    else if (key === "Enter") {
      if (pending()) confirmPending();
      else if (row?.kind === "shortcut") startRecording(row);
    } else if (key === "Backspace" || key === "Delete") resetSelected();
    else if (key === "Escape" && pending()) {
      dismiss();
      flush();
    } else return false;
    return true;
  }

  function keyup(event: KeyboardEvent) {
    if (recording() && MODIFIER_KEYS.has(event.key)) setHeld(modifiers(event).symbols);
  }

  // i は行の番号。行の外なら -1。
  function hover(event: MouseEvent, i: number) {
    if (pointer.moved(event) && i >= 0 && !recording()) select(i);
  }

  function click(i: number, part: RowPart) {
    if (i < 0 || !view()) return;
    if (recording()) {
      const same = rows()[i].id === recording();
      stopRecording();
      if (!same) select(i);
      return;
    }
    select(i);
    if (part === "less" || part === "more") step(part === "less" ? -1 : 1);
    else if (part === "confirm") confirmPending();
    else if (rows()[i].kind === "shortcut") startRecording(rows()[i]);
  }

  return {
    view,
    rows,
    index,
    recording,
    held,
    pending,
    note,
    hints,
    open,
    close,
    refresh,
    keydown,
    keyup,
    hover,
    click,
  };
}
