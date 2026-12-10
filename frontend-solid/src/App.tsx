import { createMemo, createSignal, flush, For, onSettled, Show } from "solid-js";
import { css } from "../styled-system/css";
import { ago, Glyph, Hint } from "./ui";
import { api, errorText, on, type Item, type View } from "./wails";

const keyOf = (item?: Item) => item && item.plugin + "\n" + item.id;

const painted = () =>
  Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise((resolve) => setTimeout(resolve, 120)),
  ]);

export function App() {
  let input!: HTMLInputElement;

  const [views, setViews] = createSignal<View[]>([]);
  const [mode, setMode] = createSignal("");
  const [items, setItems] = createSignal<Item[]>([]);
  const [selected, setSelected] = createSignal(0);
  const [empty, setEmpty] = createSignal("");
  const [flashText, setFlashText] = createSignal("");

  const view = createMemo(() => views().find((v) => v.id === mode()));

  let searchSeq = 0;
  let closeSeq = 0;
  let searched: Promise<void> = Promise.resolve();
  let blanked = false;
  let openedAt = 0;
  let ignoreNextMouseMove = true;
  let lastMouse = "";
  let flashTimer = 0;

  const viewAt = (step: number) => {
    const list = views();
    const index = Math.max(0, list.findIndex((v) => v.id === mode()));
    return list[(index + step + list.length) % list.length];
  };

  function select(index: number, scroll = true) {
    const next = Math.max(0, Math.min(index, items().length - 1));
    setSelected(next);
    flush();
    if (scroll) document.getElementById("row-" + next)?.scrollIntoView({ block: "nearest" });
  }

  async function search(keep?: string) {
    const current = view();
    if (!current || blanked) return;
    const seq = ++searchSeq;
    let result: Item[] = [];
    try {
      result = (await api.search(current.id, input.value)) ?? [];
    } catch (err) {
      console.error(err);
    }
    if (seq !== searchSeq) return;
    const query = input.value.trim();
    setItems(result);
    setEmpty(result.length > 0 ? "" : query ? `「${query}」に一致するものはありません` : current.empty);
    const kept = keep ? result.findIndex((item) => keyOf(item) === keep) : -1;
    flush();
    select(kept >= 0 ? kept : 0);
  }

  const refresh = (keep?: string) => {
    searched = search(keep).catch((err) => console.error(err));
    return searched;
  };

  function clearResults() {
    searchSeq++;
    setItems([]);
    setEmpty("");
  }

  async function blank() {
    blanked = true;
    input.value = "";
    clearResults();
    await painted();
  }

  async function closePanel() {
    const seq = ++closeSeq;
    await blank();
    if (seq === closeSeq) api.hide().catch(console.error);
  }

  function flash(message: string) {
    setFlashText(message);
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => setFlashText(""), 3000);
  }

  async function activate(item?: Item) {
    if (!item) return;
    const seq = ++closeSeq;
    const typed = input.value;
    const action = api.run(item.plugin, item.id);
    action.catch(() => {});
    await blank();
    try {
      await action;
    } catch (err) {
      if (seq !== closeSeq) return;
      blanked = false;
      input.value = typed;
      await refresh(keyOf(item));
      flash(errorText(err));
      return;
    }
    if (seq === closeSeq) api.hide().catch(console.error);
  }

  async function removeSelected() {
    const list = items();
    const item = list[selected()];
    if (!item || !view()?.removable) return;
    const neighbour = list[selected() + 1] ?? list[selected() - 1];
    try {
      await api.remove(item.plugin, item.id);
    } catch (err) {
      console.error(err);
    }
    await refresh(keyOf(neighbour));
  }

  function showMode(next: string) {
    input.value = "";
    setMode(views().some((v) => v.id === next) ? next : views()[0].id);
    flush();
    clearTimeout(flashTimer);
    setFlashText("");
    api.modeChanged(mode()).catch(console.error);
    refresh();
    input.focus();
  }

  function switchMode(next: string) {
    if (next !== mode() && !blanked) showMode(next);
  }

  function openPanel(next: string) {
    closeSeq++;
    blanked = false;
    openedAt = performance.now();
    ignoreNextMouseMove = true;
    showMode(next);
  }

  function keydown(event: KeyboardEvent) {
    if (!view()) return;
    if (document.activeElement !== input && !event.metaKey) input.focus();
    if (event.isComposing || event.keyCode === 229) return;

    const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === "ArrowDown" || (ctrlOnly && key === "n")) select(selected() + 1);
    else if (key === "ArrowUp" || (ctrlOnly && key === "p")) select(selected() - 1);
    else if (key === "Enter") searched.then(() => activate(items()[selected()]));
    else if (key === "Tab") switchMode(viewAt(event.shiftKey ? -1 : 1).id);
    else if (key === "Escape") {
      if (input.value) {
        input.value = "";
        refresh();
      } else closePanel();
    } else if (ctrlOnly && key === "x" && view()?.removable) removeSelected();
    else return;
    event.preventDefault();
  }

  onSettled(() => {
    const ready = (async () => {
      const list = await api.views();
      setViews(list);
      flush();
      showMode(list[0].id);
    })().catch(console.error);

    const offs = [
      on("show", async (next: string) => {
        await ready;
        openPanel(next);
      }),
      on("hide", () => closePanel()),
      on("changed", (pluginID: string) => {
        const affected = views().some((v) => v.id === pluginID) ? pluginID : views()[0]?.id;
        if (mode() === affected) refresh(keyOf(items()[selected()]));
      }),
    ];

    const onBlur = () => {
      if (performance.now() - openedAt > 150) closePanel();
    };
    const onFocus = () => input.focus();
    const onMouseDown = (event: MouseEvent) => {
      if (event.target !== input) event.preventDefault();
    };
    document.addEventListener("keydown", keydown);
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      offs.forEach((off) => off());
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  });

  function hover(event: MouseEvent, index: number) {
    const position = `${event.screenX},${event.screenY}`;
    const moved = position !== lastMouse && !ignoreNextMouseMove;
    lastMouse = position;
    ignoreNextMouseMove = false;
    if (moved && index !== selected()) select(index, false);
  }

  return (
    <div class={styles.shell}>
      <header class={styles.search}>
        <span class={styles.glyph} aria-hidden="true">
          <Glyph path={view()?.glyph} size={22} />
        </span>
        <input
          ref={input}
          id="query"
          class={styles.query}
          type="text"
          role="combobox"
          aria-controls="list"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={items().length ? "row-" + selected() : undefined}
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck={false}
          autofocus
          placeholder={view()?.placeholder ?? ""}
          onInput={() => refresh()}
        />
        <div id="modes" class={styles.modes}>
          <For each={views()}>
            {(v) => (
              <button
                type="button"
                tabindex="-1"
                data-mode={v.id}
                class={styles.mode}
                aria-pressed={v.id === mode() ? "true" : "false"}
                onClick={() => switchMode(v.id)}
              >
                {v.name}
              </button>
            )}
          </For>
        </div>
      </header>

      <main class={styles.main}>
        <ul id="list" role="listbox" aria-label="検索結果" class={styles.list}>
          <For each={items()}>
            {(item, index) => (
              <li
                id={"row-" + index()}
                data-index={index()}
                role="option"
                aria-selected={index() === selected() ? "true" : "false"}
                class={styles.row}
                onMouseMove={(event) => hover(event, index())}
                onClick={() => {
                  select(index(), false);
                  activate(item);
                }}
              >
                <span class={styles.lead}>
                  <Show
                    when={item.icon || item.thumb}
                    fallback={<Show when={item.glyph}>{(path) => <Glyph path={path()} />}</Show>}
                  >
                    {(src) => (
                      <img
                        src={src()}
                        alt=""
                        draggable={false}
                        decoding="async"
                        class={item.icon ? styles.icon : styles.thumb}
                        onError={(event) => (event.currentTarget.hidden = true)}
                      />
                    )}
                  </Show>
                </span>
                <span class={styles.name}>{item.title}</span>
                <Show when={item.subtitle}>
                  <span class={styles.sub}>{item.subtitle}</span>
                </Show>
                <Show when={item.time}>{(time) => <time class={styles.when}>{ago(time())}</time>}</Show>
              </li>
            )}
          </For>
        </ul>
        <Show when={empty()}>
          <p id="empty" class={styles.empty}>{empty()}</p>
        </Show>
      </main>

      <footer id="hints" class={styles.hints}>
        <Show
          when={!flashText()}
          fallback={<span>{flashText()}</span>}
        >
          <Show when={items()[selected()]}>
            {(item) => <Hint kbd="↵" label={item().action || "実行"} />}
          </Show>
          <Show when={items()[selected()] && view()?.removable}>
            <Hint kbd="⌃X" label="削除" />
          </Show>
          <Show when={views().length > 1}>
            <Hint kbd="⇥" label={viewAt(1)?.name ?? ""} />
          </Show>
          <Hint kbd="esc" label="閉じる" last />
        </Show>
      </footer>
    </div>
  );
}

const ellipsis = { minWidth: 0, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } as const;

const styles = {
  shell: css({ display: "grid", gridTemplateRows: "58px minmax(0, 1fr) 30px", height: "100%" }),
  search: css({
    display: "flex",
    alignItems: "center",
    gap: "gap",
    px: "gutter",
    borderBottom: "1px solid {colors.hairline}",
  }),
  glyph: css({ flex: "none", display: "grid", placeItems: "center", w: "icon", h: "icon", color: "accent" }),
  query: css({
    flex: 1,
    minWidth: 0,
    p: 0,
    border: 0,
    outline: 0,
    bg: "transparent",
    color: "ink",
    caretColor: "accent",
    font: "inherit",
    fontSize: "21px",
    letterSpacing: "-0.01em",
    _placeholder: { color: "ink3" },
  }),
  modes: css({ flex: "none", display: "flex", p: "2px", borderRadius: "8px", bg: "select" }),
  mode: css({
    px: "10px",
    py: "4px",
    border: 0,
    borderRadius: "6px",
    bg: "transparent",
    color: "ink2",
    font: "inherit",
    fontSize: "12px",
    cursor: "default",
    _pressed: {
      bg: "raised",
      color: "ink",
      boxShadow: "0 0 0 0.5px var(--colors-hairline), 0 1px 2px rgba(0, 0, 0, 0.12)",
    },
    _focusVisible: { outline: "2px solid", outlineColor: "accent", outlineOffset: "1px" },
  }),
  main: css({ position: "relative", display: "grid", gridTemplateRows: "minmax(0, 1fr)", minHeight: 0 }),
  list: css({ minHeight: 0, m: 0, p: 0, listStyle: "none", overflowY: "auto", overscrollBehavior: "contain" }),
  row: css({
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: "gap",
    h: "row",
    px: "gutter",
    _selected: {
      bg: "select",
      _before: {
        content: '""',
        position: "absolute",
        left: 0,
        top: "9px",
        bottom: "9px",
        w: "3px",
        borderRadius: "0 2px 2px 0",
        bg: "accent",
      },
    },
  }),
  lead: css({ flex: "none", display: "grid", placeItems: "center", w: "icon", h: "icon", color: "ink3" }),
  icon: css({ display: "block", w: "icon", h: "icon" }),
  thumb: css({
    display: "block",
    w: "icon",
    h: "icon",
    objectFit: "cover",
    borderRadius: "5px",
    bg: "raised",
    boxShadow: "0 0 0 0.5px var(--colors-hairline)",
  }),
  name: css({ flex: "0 1 auto", ...ellipsis, fontWeight: 500 }),
  sub: css({ flex: "1 1 0", ...ellipsis, color: "ink3", fontSize: "12px" }),
  when: css({ flex: "none", ml: "auto", color: "ink3", fontSize: "11.5px", fontVariantNumeric: "tabular-nums" }),
  empty: css({
    position: "absolute",
    inset: 0,
    display: "grid",
    placeItems: "center",
    m: 0,
    px: "48px",
    pb: "24px",
    bg: "surface",
    color: "ink2",
    fontSize: "13px",
    lineHeight: 1.7,
    textAlign: "center",
    whiteSpace: "pre-line",
  }),
  hints: css({
    display: "flex",
    alignItems: "center",
    gap: "18px",
    px: "gutter",
    borderTop: "1px solid {colors.hairline}",
    color: "ink2",
    fontSize: "11.5px",
    whiteSpace: "nowrap",
  }),
};
