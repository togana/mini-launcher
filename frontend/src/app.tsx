import { createMemo, createSignal, flush, For, onSettled, Show } from "solid-js";
import { css, cva } from "../styled-system/css";
import { Preview, type Shown } from "./preview";
import { createSettings, SettingsPanel } from "./settings";
import * as row from "./styles";
import { ago, Glyph, GLYPH_SETTINGS, Hints, type HintSpec } from "./ui";
import { api, errorText, on, type Item, type PreviewContent, type View } from "./wails";

const SETTINGS = "settings";

const keyOf = (item?: Item) => item && item.plugin + "\n" + item.id;

// ウィンドウが隠れていると描画が止まるので、待ち時間には上限をつける。
const painted = () =>
  Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise((resolve) => setTimeout(resolve, 120)),
  ]);

const isSettingsKey = (event: KeyboardEvent) =>
  event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (event.key === "," || event.code === "Comma");

export function App() {
  let input!: HTMLInputElement;
  let listEl!: HTMLUListElement;
  let settingsList!: HTMLElement;
  let previewBody!: HTMLElement;

  const [views, setViews] = createSignal<View[]>([]);
  const [mode, setMode] = createSignal("launcher");
  const [items, setItems] = createSignal<Item[]>([]);
  const [selected, setSelected] = createSignal(0);
  const [empty, setEmpty] = createSignal("");
  const [flashText, setFlashText] = createSignal("");
  const [shown, setShown] = createSignal<Shown | null>(null);

  const view = createMemo(() => views().find((v) => v.id === mode()));
  const inSettings = () => mode() === SETTINGS;
  const settings = createSettings(views);

  let returnMode = "launcher";
  // Go が "show" のたびに渡す番号。閉じるときに添えて、そのあと開き直していたら Go が隠さないようにする。
  let openToken = 0;
  let searchSeq = 0;
  let previewSeq = 0;
  let closeSeq = 0;
  let searched: Promise<void> = Promise.resolve();
  let blanked = false;
  let openedAt = 0;
  let ignoreNextMouseMove = true;
  let lastMouse = "";
  let flashTimer = 0;
  const previews = new Map<string, PreviewContent>();

  const nextView = (step = 1) => {
    const list = views();
    const index = Math.max(0, list.findIndex((v) => v.id === mode()));
    return list[(index + step + list.length) % list.length];
  };
  const focusTarget = () => (inSettings() ? settingsList : input);

  const launcherHints = createMemo(() => {
    const current = view();
    const item = items()[selected()];
    const hints: HintSpec[] = [];
    if (!current) return hints;
    if (item) hints.push({ kbd: "↵", label: item.action || "実行" });
    if (item && current.removable) hints.push({ kbd: "⌃X", label: "削除" });
    if (views().length > 1) hints.push({ kbd: "⇥", label: nextView().name });
    hints.push({ kbd: "⌘,", label: "設定" });
    return hints;
  });

  function changeMode(next: string) {
    const target = views().some((v) => v.id === next) || next === SETTINGS ? next : views()[0].id;
    setMode(target);
    clearTimeout(flashTimer);
    setFlashText("");
    flush();
  }

  function select(index: number, scroll = true) {
    const next = Math.max(0, Math.min(index, items().length - 1));
    setSelected(next);
    clearTimeout(flashTimer);
    setFlashText("");
    flush();
    if (scroll) document.getElementById("row-" + next)?.scrollIntoView({ block: "nearest" });
    preview(items()[next]);
  }

  function preview(item?: Item) {
    const seq = ++previewSeq;
    if (!item || !view()?.preview) {
      setShown(null);
      return;
    }
    const key = keyOf(item)!;
    const cached = previews.get(key);
    if (cached) {
      showPreview(cached, item);
      return;
    }
    showPreview(item.thumb ? {} : { text: item.title }, item);
    api.preview(item.plugin, item.id).then(
      (content) => {
        previews.set(key, content);
        if (seq === previewSeq) showPreview(content, item);
      },
      () => {},
    );
  }

  function showPreview(content: PreviewContent, item: Item) {
    setShown({ content, item });
    flush();
    if (!content.image && content.text !== undefined) previewBody.scrollTop = 0;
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
    flush();
    const kept = keep ? result.findIndex((item) => keyOf(item) === keep) : -1;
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
    flush();
    preview(undefined);
  }

  // WebView は隠れている間は描き直さない。そのため空にしてから閉じないと、
  // 次に開いた瞬間に前回の検索結果が一瞬見えてしまう。
  async function blank() {
    blanked = true;
    input.value = "";
    clearResults();
    settings.close();
    await painted();
  }

  async function closePanel() {
    const seq = ++closeSeq;
    const token = openToken;
    await blank();
    if (seq === closeSeq) api.hide(token).catch(console.error);
  }

  function flash(message: string) {
    setFlashText(message);
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => setFlashText(""), 3000);
  }

  async function activate(item?: Item) {
    if (!item) return;
    const seq = ++closeSeq;
    const token = openToken;
    const typed = input.value;
    const action = api.run(item.plugin, item.id, item.data ?? "");
    action.catch(() => {});
    await blank();
    try {
      await action;
    } catch (err) {
      if (seq !== closeSeq) return;
      blanked = false;
      if (!view()) return;
      input.value = typed;
      await refresh(keyOf(item));
      flash(errorText(err));
      return;
    }
    if (seq === closeSeq) api.hide(token).catch(console.error);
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
    previews.delete(keyOf(item)!);
    await refresh(keyOf(neighbour));
  }

  function showMode(next: string) {
    if (!inSettings()) returnMode = mode();
    settings.close();
    input.value = "";
    changeMode(next);
    if (inSettings()) {
      clearResults();
      settings.open();
    } else {
      listEl.scrollTop = 0;
      refresh();
    }
    focusTarget().focus();
  }

  function switchMode(next: string) {
    if (next !== mode() && !blanked) showMode(next);
  }

  const toggleSettings = () => switchMode(inSettings() ? returnMode : SETTINGS);

  function openPanel(next: string) {
    closeSeq++;
    blanked = false;
    openedAt = performance.now();
    ignoreNextMouseMove = true;
    previews.clear();
    showMode(next);
  }

  function settingsKeydown(event: KeyboardEvent) {
    if (!settings.capturing() && isSettingsKey(event)) toggleSettings();
    else if (settings.keydown(event)) return true;
    else if (event.key === "Escape") closePanel();
    else if (event.key === "Tab") switchMode(views()[0].id);
    else return false;
    return true;
  }

  function keydown(event: KeyboardEvent) {
    if (inSettings()) {
      if (settingsKeydown(event)) event.preventDefault();
      return;
    }
    if (!view()) return;

    if (document.activeElement !== input && !event.metaKey) input.focus();

    // 日本語入力の変換中は、Enter・矢印・Esc を IME に任せる。
    // WebKit は確定の Enter で isComposing が false になるため keyCode 229 も見る。
    if (event.isComposing || event.keyCode === 229) return;

    const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (isSettingsKey(event)) toggleSettings();
    else if (key === "ArrowDown" || (ctrlOnly && key === "n")) select(selected() + 1);
    else if (key === "ArrowUp" || (ctrlOnly && key === "p")) select(selected() - 1);
    else if (key === "Enter") searched.then(() => activate(items()[selected()]));
    else if (key === "Tab") switchMode(nextView(event.shiftKey ? -1 : 1).id);
    else if (key === "Escape") {
      if (input.value) {
        input.value = "";
        refresh();
      } else closePanel();
    } else if (ctrlOnly && key === "x" && view()!.removable) removeSelected();
    else return;
    event.preventDefault();
  }

  const inPreviewText = (node: EventTarget | null) =>
    node instanceof Node && Boolean(previewBody.querySelector("pre")?.contains(node));

  const nothingSelected = () => {
    const selection = window.getSelection();
    return !selection || selection.isCollapsed;
  };

  onSettled(() => {
    const ready = (async () => {
      const list = await api.views();
      setViews(list);
      flush();
      returnMode = list[0].id;
      changeMode(list[0].id);
      await refresh();
    })().catch(console.error);

    const offs = [
      on("show", async (data: { view: string; token: number }) => {
        await ready;
        openToken = data.token;
        openPanel(data.view);
      }),
      // 開いているときにショートカットが押された。同じビューなら閉じ、ほかのビューなら Go に出し直してもらう。
      on("toggle", async (view: string) => {
        await ready;
        if (!blanked && mode() === view) closePanel();
        else api.show(view).catch(console.error);
      }),
      on("changed", (view: string) => {
        if (inSettings()) {
          settings.refresh();
          return;
        }
        if (mode() !== view) return;
        // 同じ行でも中身（コピー元のアプリなど）が変わっていることがあるので、プレビューは取り直す。
        previews.clear();
        refresh(keyOf(items()[selected()]));
      }),
    ];

    const listeners: [EventTarget, string, (event: any) => void][] = [
      [document, "keydown", keydown],
      [document, "keyup", (event: KeyboardEvent) => settings.keyup(event)],
      [
        document,
        "mousedown",
        (event: MouseEvent) => {
          if (event.target !== input && !inPreviewText(event.target)) event.preventDefault();
        },
      ],
      [
        document,
        "mouseup",
        () => {
          if (!inSettings() && document.activeElement !== input && nothingSelected()) input.focus();
        },
      ],
      [window, "focus", () => focusTarget().focus()],
      [
        window,
        "blur",
        () => {
          if (performance.now() - openedAt > 150) closePanel();
        },
      ],
    ];
    for (const [target, type, handler] of listeners) target.addEventListener(type, handler);
    return () => {
      offs.forEach((off) => off());
      for (const [target, type, handler] of listeners) target.removeEventListener(type, handler);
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
        <span id="glyph" class={styles.glyph} aria-hidden="true">
          <Show when={inSettings() ? GLYPH_SETTINGS : view()?.glyph}>{(path) => <Glyph path={path()} size={22} />}</Show>
        </span>
        <input
          ref={input}
          id="query"
          class={[styles.query, { [styles.hidden]: inSettings() }]}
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
        <h1 id="title" class={[styles.title, { [styles.hidden]: !inSettings() }]}>
          設定
        </h1>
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
        <button
          type="button"
          id="settings-button"
          class={styles.tool}
          aria-label="設定"
          aria-pressed={inSettings() ? "true" : "false"}
          title="設定（⌘,）"
          tabindex="-1"
          onClick={toggleSettings}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M4 7h9.5M18.5 7H20M4 12h1.5M10.5 12H20M4 17h7.5M16.5 17H20" />
            <circle cx="16" cy="7" r="2.5" />
            <circle cx="8" cy="12" r="2.5" />
            <circle cx="14" cy="17" r="2.5" />
          </svg>
        </button>
      </header>

      <main class={styles.main({ preview: !!view()?.preview })}>
        <ul
          ref={listEl}
          id="list"
          role="listbox"
          aria-label="検索結果"
          class={[row.list, { [styles.hidden]: inSettings() }]}
        >
          <For each={items()}>
            {(item, index) => (
              <li
                id={"row-" + index()}
                data-index={index()}
                role="option"
                aria-selected={index() === selected() ? "true" : "false"}
                class={row.row}
                onMouseMove={(event) => hover(event, index())}
                onClick={() => {
                  select(index(), false);
                  activate(items()[selected()]);
                }}
              >
                <span class={row.lead}>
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
                        class={item.icon ? row.icon : row.thumb}
                        onError={(event) => event.currentTarget.remove()}
                      />
                    )}
                  </Show>
                </span>
                <span class={row.name({ compact: !!view()?.preview })}>{item.title}</span>
                <Show when={item.subtitle}>
                  <span class={row.sub}>{item.subtitle}</span>
                </Show>
                <Show when={item.time}>{(time) => <time class={row.when}>{ago(time())}</time>}</Show>
              </li>
            )}
          </For>
        </ul>
        <Preview shown={shown()} visible={!!view()?.preview} ref={(el) => (previewBody = el)} />
        <Show when={empty() && !inSettings()}>
          <p id="empty" class={styles.empty}>
            {empty()}
          </p>
        </Show>
        <SettingsPanel settings={settings} visible={inSettings()} listRef={(el) => (settingsList = el)} />
      </main>

      <Show
        when={inSettings()}
        fallback={<Hints hints={launcherHints()} escape="閉じる" flash={flashText()} />}
      >
        <Hints hints={settings.hints().list} escape={settings.hints().escape} />
      </Show>
    </div>
  );
}

const styles = {
  shell: css({ display: "grid", gridTemplateRows: "58px minmax(0, 1fr) 30px", height: "100%" }),
  hidden: css({ display: "none!" }),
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
  title: css({
    flex: 1,
    minWidth: 0,
    m: 0,
    fontSize: "21px",
    fontWeight: 600,
    letterSpacing: "-0.01em",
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
      boxShadow: "0 0 0 0.5px {colors.hairline}, 0 1px 2px rgba(0, 0, 0, 0.12)",
    },
    _focusVisible: row.focusRing,
  }),
  tool: css({
    flex: "none",
    display: "grid",
    placeItems: "center",
    w: "28px",
    h: "28px",
    ml: "-6px",
    p: 0,
    border: 0,
    borderRadius: "8px",
    bg: "transparent",
    color: "ink2",
    cursor: "default",
    "&:hover, &[aria-pressed=true]": { bg: "select", color: "ink" },
    _focusVisible: row.focusRing,
  }),
  main: cva({
    base: {
      position: "relative",
      display: "grid",
      gridTemplateColumns: "minmax(0, 1fr)",
      gridTemplateRows: "minmax(0, 1fr)",
      minHeight: 0,
    },
    variants: { preview: { true: { gridTemplateColumns: "300px minmax(0, 1fr)" } } },
  }),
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
};
