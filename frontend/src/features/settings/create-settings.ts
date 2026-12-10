import { createMemo, createSignal, flush } from "solid-js";
import { api, errorText, type SettingsView, type View } from "../../api/wails";
import type { HintSpec } from "../../ui/hints";
import { INPUT_SOURCE_CODES, keyName, MODIFIER_KEYS, modifiers } from "./keys";
import { buildRows, neighbour, type ChoiceRow, type Row } from "./rows";

const NOTE_SHORTCUT =
  "ほかのアプリや macOS が使っているキーと重なると、うまく動かないことがあります。\n" +
  "Spotlight の ⌘Space を使うときは、先にシステム設定でそちらのショートカットをオフにしてください。";
const NOTE_RECORDING = "割り当てたいキーを押してください。⌘ ⌃ ⌥ のいずれかと、英数字・Space・F1〜F20 を組み合わせます。";

type Pending = { id: string; value: number; warning: string };

export type SettingsController = ReturnType<typeof createSettings>;

export function createSettings(views: () => View[]) {
  const [view, setView] = createSignal<SettingsView | null>(null);
  const [selected, setSelected] = createSignal(0);
  const [recording, setRecording] = createSignal<string | null>(null);
  const [held, setHeld] = createSignal<string[]>([]);
  const [pending, setPending] = createSignal<Pending | null>(null);
  const [notice, setNotice] = createSignal("");

  let session = 0;
  let queue: Promise<void> = Promise.resolve();
  let lastMouse = "";
  let mouseArmed = false;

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

  function enqueue(task: () => Promise<void> | void) {
    queue = queue.then(task).catch((err) => console.error(err));
    return queue;
  }

  async function reload() {
    const mine = session;
    const next = await api.settings();
    if (mine !== session) return;
    setView(next);
    flush();
  }

  function reset() {
    session++;
    setView(null);
    setSelected(0);
    setRecording(null);
    setPending(null);
    setHeld([]);
    setNotice("");
    mouseArmed = false;
    flush();
  }

  function open() {
    reset();
    enqueue(reload);
  }

  function close() {
    if (recording()) enqueue(() => api.resumeShortcuts());
    reset();
  }

  function refresh() {
    if (view() && !recording() && !pending()) enqueue(reload);
  }

  function select(i: number) {
    const next = Math.max(0, Math.min(i, rows().length - 1));
    if (next === index()) return;
    setSelected(next);
    setPending(null);
    setNotice("");
    flush();
  }

  function startRecording(row: Row) {
    setRecording(row.id);
    setHeld([]);
    setPending(null);
    setNotice("");
    flush();
    enqueue(() => api.suspendShortcuts());
  }

  function stopRecording() {
    setRecording(null);
    setHeld([]);
    setNotice("");
    flush();
    enqueue(async () => {
      await api.resumeShortcuts();
      await reload();
    });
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
    const id = recording();
    enqueue(async () => {
      if (recording() !== id) return;
      try {
        await api.setShortcut(id!, accelerator);
      } catch (err) {
        if (recording() !== id) return;
        setNotice(errorText(err));
        setHeld([]);
        flush();
        return;
      }
      if (recording() === id) stopRecording();
    });
  }

  async function setChoice(row: ChoiceRow, value: number, confirmed: boolean) {
    const mine = session;
    setNotice("");
    if (value === row.value) {
      setPending(null);
      flush();
      return;
    }
    try {
      const result = await api.setOption(row.plugin, row.option, value, confirmed);
      if (mine !== session) return;
      if (result.applied) {
        setPending(null);
        await reload();
      } else {
        setPending({ id: row.id, value, warning: result.warning });
        flush();
      }
    } catch (err) {
      if (mine !== session) return;
      setPending(null);
      setNotice(errorText(err));
      await reload();
    }
  }

  function step(direction: number) {
    enqueue(async () => {
      const row = current();
      if (row?.kind !== "choice") return;
      const p = pending();
      const from = p?.id === row.id ? p.value : row.value;
      const to = neighbour(row, from, direction);
      if (to !== undefined) await setChoice(row, to, false);
    });
  }

  function confirmPending() {
    enqueue(async () => {
      const p = pending();
      const row = p && rows().find((r) => r.id === p.id);
      if (row?.kind === "choice") await setChoice(row, p!.value, true);
    });
  }

  function resetSelected() {
    enqueue(async () => {
      const mine = session;
      const row = current();
      if (!row || row.isDefault) return;
      if (row.kind === "choice") {
        await setChoice(row, row.default, false);
        return;
      }
      setPending(null);
      try {
        await api.resetShortcut(row.id);
        setNotice("");
      } catch (err) {
        setNotice(errorText(err));
      }
      if (mine === session) await reload();
    });
  }

  function keydown(event: KeyboardEvent) {
    if (recording()) {
      record(event);
      return true;
    }
    if (!view()) return false;

    const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const row = current();
    if (key === "ArrowDown" || (ctrlOnly && key === "n")) select(index() + 1);
    else if (key === "ArrowUp" || (ctrlOnly && key === "p")) select(index() - 1);
    else if (key === "ArrowLeft") step(-1);
    else if (key === "ArrowRight") step(1);
    else if (key === "Enter") {
      if (pending()) confirmPending();
      else if (row.kind === "shortcut") startRecording(row);
    } else if (key === "Backspace" || key === "Delete") resetSelected();
    else if (key === "Escape" && pending()) {
      setPending(null);
      flush();
    } else return false;
    return true;
  }

  function keyup(event: KeyboardEvent) {
    if (recording() && MODIFIER_KEYS.has(event.key)) setHeld(modifiers(event).symbols);
  }

  const rowIndexOf = (event: Event) => {
    const target = (event.target as Element).closest<HTMLElement>("[role=option]");
    return target ? Number(target.dataset.index) : -1;
  };

  function mousemove(event: MouseEvent) {
    const position = `${event.screenX},${event.screenY}`;
    const moved = mouseArmed && position !== lastMouse;
    lastMouse = position;
    mouseArmed = true;
    const i = rowIndexOf(event);
    if (moved && i >= 0 && !recording()) select(i);
  }

  function click(event: MouseEvent) {
    const i = rowIndexOf(event);
    if (i < 0 || !view()) return;
    if (recording()) {
      const same = rows()[i].id === recording();
      stopRecording();
      if (!same) select(i);
      return;
    }
    const target = event.target as Element;
    const stepButton = target.closest<HTMLElement>("[data-step]");
    const confirm = target.closest("[data-confirm]");
    select(i);
    if (stepButton) step(Number(stepButton.dataset.step));
    else if (confirm) confirmPending();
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
    capturing: () => recording() !== null,
    keydown,
    keyup,
    mousemove,
    click,
  };
}
