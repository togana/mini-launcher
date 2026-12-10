import { createMemo, createSignal, flush, For, Show } from "solid-js";
import { css, cva } from "../styled-system/css";
import { styled } from "../styled-system/jsx";
import { footerBar, lead, name, row as rowStyle, tabular, truncate } from "./styles";
import { Glyph, type HintSpec } from "./ui";
import { api, errorText, type Choice, type SettingsView, type View } from "./wails";

const NOTE_SHORTCUT =
  "ほかのアプリや macOS が使っているキーと重なると、うまく動かないことがあります。\n" +
  "Spotlight の ⌘Space を使うときは、先にシステム設定でそちらのショートカットをオフにしてください。";
const NOTE_RECORDING = "割り当てたいキーを押してください。⌘ ⌃ ⌥ のいずれかと、英数字・Space・F1〜F20 を組み合わせます。";

type ShortcutRow = { kind: "shortcut"; id: string; label: string; glyph?: string; keys: string[]; isDefault: boolean };
type ChoiceRow = {
  kind: "choice";
  id: string;
  plugin: string;
  option: string;
  label: string;
  glyph?: string;
  value: number;
  default: number;
  choices: Choice[];
  note?: string;
  isDefault: boolean;
};
type Row = ShortcutRow | ChoiceRow;
type Pending = { id: string; value: number; warning: string };

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn", "FnLock", "Hyper", "Super", "OS", "AltGraph"]);
const INPUT_SOURCE_CODES = new Set(["Lang1", "Lang2", "KanaMode", "Convert", "NonConvert"]);

function buildRows(view: SettingsView | null, views: View[]): Row[] {
  if (!view) return [];
  const shortcuts: Row[] = view.shortcuts.map((s) => ({
    kind: "shortcut",
    id: s.id,
    label: s.label,
    glyph: views.find((v) => v.id === s.id)?.glyph,
    keys: s.keys,
    isDefault: s.isDefault,
  }));
  const options: Row[] = view.options.map((o) => ({
    kind: "choice",
    id: `${o.plugin}-${o.id}`,
    plugin: o.plugin,
    option: o.id,
    label: o.label,
    glyph: o.glyph,
    value: o.value,
    default: o.default,
    choices: o.choices,
    note: o.note,
    isDefault: o.value === o.default,
  }));
  return [...shortcuts, ...options];
}

const labelOf = (row: ChoiceRow, value: number) => row.choices.find((c) => c.value === value)?.label ?? String(value);

function neighbour(row: ChoiceRow, from: number, direction: number) {
  const index = row.choices.findIndex((c) => c.value === from);
  return index < 0 ? undefined : row.choices[index + direction]?.value;
}

function modifiers(event: KeyboardEvent) {
  const all = (
    [
      [event.ctrlKey, "Ctrl", "⌃"],
      [event.altKey, "Option", "⌥"],
      [event.shiftKey, "Shift", "⇧"],
      [event.metaKey, "Cmd", "⌘"],
    ] as const
  ).filter(([down]) => down);
  return { names: all.map(([, n]) => n), symbols: all.map(([, , symbol]) => symbol) };
}

function keyName(event: KeyboardEvent) {
  const code = event.code ?? "";
  if (code.startsWith("Numpad")) return null;
  if (/^[a-z0-9]$/i.test(event.key)) return event.key.toUpperCase();
  // ⌥ や ⇧ を押していると key は記号になる（⌥V は「√」）ので、キーの位置から求める。
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
  if ((m = /^Digit([0-9])$/.exec(code))) return m[1];
  if (code === "Space") return "Space";
  if (/^F([1-9]|1[0-9]|20)$/.test(code)) return code;
  return null;
}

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

export function SettingsPanel(props: { settings: SettingsController; visible: boolean; listRef: (el: HTMLElement) => void }) {
  const s = props.settings;
  return (
    <section id="settings" aria-label="設定" class={[styles.section, { [styles.hidden]: !props.visible }]}>
      <ul
        ref={props.listRef}
        id="settings-list"
        role="listbox"
        aria-label="設定項目"
        tabindex="-1"
        aria-activedescendant={s.rows().length ? "setting-" + s.rows()[s.index()].id : undefined}
        class={styles.list}
        onMouseMove={(event) => s.mousemove(event)}
        onClick={(event) => s.click(event)}
      >
        <For each={s.rows()}>
          {(row, i) => (
            <>
              <Show when={row.kind === "choice" && s.rows()[i() - 1]?.kind === "shortcut"}>
                <li role="presentation" class={styles.divider} />
              </Show>
              <li
                id={"setting-" + row.id}
                data-index={i()}
                role="option"
                aria-selected={i() === s.index() ? "true" : "false"}
                class={rowStyle}
              >
                <span class={lead}>
                  <Show when={row.glyph}>{(path) => <Glyph path={path()} />}</Show>
                </span>
                <span class={name()}>{row.label}</span>
                {row.kind === "shortcut" ? (
                  <ShortcutValue row={row} settings={s} selected={i() === s.index()} />
                ) : (
                  <ChoiceValue row={row} settings={s} selected={i() === s.index()} />
                )}
              </li>
            </>
          )}
        </For>
      </ul>
      <p id="settings-note" role="status" class={styles.note({ warn: s.note().warn })}>
        {s.note().text}
      </p>
      <p id="settings-usage" class={footerBar}>
        <span id="usage-amount" class={tabular}>{s.view()?.summary ?? ""}</span>
        <span id="usage-dir" class={truncate}>{s.view()?.dir ?? ""}</span>
      </p>
    </section>
  );
}

function Keycaps(props: { keys: string[] }) {
  return (
    <span class={styles.keys}>
      <For each={props.keys}>{(key) => <kbd>{key}</kbd>}</For>
    </span>
  );
}

function ShortcutValue(props: { row: ShortcutRow; settings: SettingsController; selected: boolean }) {
  const active = () => props.settings.recording() === props.row.id;
  return (
    <Show when={active()} fallback={<span class={styles.value({ selected: props.selected })}><Keycaps keys={props.row.keys} /></span>}>
      <span class={styles.value({ selected: props.selected, recording: true })}>
        <Show when={props.settings.held().length > 0}>
          <Keycaps keys={props.settings.held()} />
        </Show>
        <span class={styles.prompt}>{props.settings.held().length > 0 ? "＋ キー" : "キーを押してください"}</span>
      </span>
    </Show>
  );
}

function ChoiceValue(props: { row: ChoiceRow; settings: SettingsController; selected: boolean }) {
  const waiting = () => props.settings.pending()?.id === props.row.id;
  const shown = () => (waiting() ? props.settings.pending()!.value : props.row.value);
  return (
    <span class={styles.value({ selected: props.selected })}>
      <StepButton direction={-1} row={props.row} from={shown()} selected={props.selected} />
      <span class={styles.amount({ pending: waiting() })}>{labelOf(props.row, shown())}</span>
      <StepButton direction={1} row={props.row} from={shown()} selected={props.selected} />
      <Show when={waiting()}>
        <button type="button" tabindex="-1" data-confirm class={styles.confirm}>
          消して変更
        </button>
      </Show>
    </span>
  );
}

const Step = styled("button", {
  base: {
    display: "grid",
    placeItems: "center",
    w: "22px",
    h: "22px",
    p: 0,
    border: 0,
    borderRadius: "6px",
    bg: "transparent",
    color: "ink3",
    cursor: "default",
    opacity: 0.55,
    _disabled: { opacity: 0.25, bg: "transparent" },
  },
  variants: {
    selected: {
      true: { color: "ink2", opacity: 1, "&:hover:not(:disabled)": { bg: "select", color: "ink" } },
    },
  },
});

function StepButton(props: { direction: number; row: ChoiceRow; from: number; selected: boolean }) {
  return (
    <Step
      type="button"
      tabindex="-1"
      data-step={props.direction}
      selected={props.selected}
      disabled={neighbour(props.row, props.from, props.direction) === undefined}
      aria-label={props.direction < 0 ? "減らす" : "増やす"}
    >
      <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d={props.direction < 0 ? "M7.5 2.5 4 6l3.5 3.5" : "M4.5 2.5 8 6 4.5 9.5"} />
      </svg>
    </Step>
  );
}

const styles = {
  section: css({ display: "grid", gridTemplateRows: "auto minmax(0, 1fr) auto", minHeight: 0 }),
  hidden: css({ display: "none" }),
  list: css({ m: 0, p: 0, listStyle: "none", outline: 0 }),
  divider: css({
    h: "1px",
    my: "6px",
    mr: "gutter",
    ml: "calc({spacing.gutter} + {sizes.icon} + {spacing.gap})",
    bg: "hairline",
  }),
  value: cva({
    base: {
      flex: "none",
      display: "flex",
      alignItems: "center",
      gap: "4px",
      ml: "auto",
      color: "ink2",
      fontSize: "13px",
      fontVariantNumeric: "tabular-nums",
    },
    variants: {
      selected: { true: { color: "ink" } },
      recording: {
        true: { h: "32px", px: "10px", borderRadius: "8px", boxShadow: "inset 0 0 0 1.5px {colors.accent}" },
      },
    },
  }),
  prompt: css({ ml: "2px" }),
  keys: css({
    display: "inline-flex",
    gap: "4px",
    "& kbd": { minWidth: "26px", height: "24px", padding: "0 7px", borderRadius: "6px", fontSize: "13px" },
  }),
  amount: cva({
    base: { minWidth: "58px", textAlign: "center" },
    variants: { pending: { true: { fontWeight: 600 } } },
  }),
  confirm: css({
    h: "24px",
    ml: "6px",
    px: "10px",
    border: 0,
    borderRadius: "6px",
    bg: "ink",
    color: "surface",
    font: "inherit",
    fontSize: "12px",
    fontWeight: 600,
    cursor: "default",
  }),
  note: cva({
    base: {
      minHeight: 0,
      m: 0,
      pt: "12px",
      pr: "48px",
      pb: 0,
      pl: "calc({spacing.gutter} + {sizes.icon} + {spacing.gap})",
      overflow: "hidden",
      color: "ink2",
      fontSize: "12.5px",
      lineHeight: 1.7,
      whiteSpace: "pre-line",
    },
    variants: { warn: { true: { color: "ink", fontWeight: 500 } } },
  }),
};
