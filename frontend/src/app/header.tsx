import { For, Show } from "solid-js";
import { css } from "../../styled-system/css";
import type { View } from "../api/wails";
import { Glyph } from "../ui/glyph";
import { focusRing, hidden } from "../ui/styles";

// 上の帯。一覧のビューでは検索欄、設定画面では見出しを出す。右にビューの切り替えと設定のボタン。
// spellcheck は、false でなく文字で渡す（Solid は、false なら属性ごと消す）。
export function Header(props: {
  glyph?: string;
  inSettings: boolean;
  placeholder: string;
  activeDescendant?: string;
  views: View[];
  mode: string;
  inputRef: (el: HTMLInputElement) => void;
  onInput: () => void;
  onMode: (id: string) => void;
  onSettings: () => void;
}) {
  return (
    <header class={styles.search}>
      <span id="glyph" class={styles.glyph} aria-hidden="true">
        <Show when={props.glyph}>{(path) => <Glyph path={path()} size={22} />}</Show>
      </span>
      <input
        ref={props.inputRef}
        id="query"
        class={[styles.query, { [hidden]: props.inSettings }]}
        type="text"
        role="combobox"
        aria-controls="list"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-activedescendant={props.activeDescendant}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        autofocus
        placeholder={props.placeholder}
        onInput={() => props.onInput()}
      />
      <h1 id="title" class={[styles.title, { [hidden]: !props.inSettings }]}>
        設定
      </h1>
      <div id="modes" class={styles.modes}>
        <For each={props.views}>
          {(v) => (
            <button
              type="button"
              tabindex="-1"
              data-mode={v.id}
              class={styles.mode}
              aria-pressed={v.id === props.mode ? "true" : "false"}
              onClick={() => props.onMode(v.id)}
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
        aria-pressed={props.inSettings ? "true" : "false"}
        title="設定（⌘,）"
        tabindex="-1"
        onClick={() => props.onSettings()}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M4 7h9.5M18.5 7H20M4 12h1.5M10.5 12H20M4 17h7.5M16.5 17H20" />
          <circle cx="16" cy="7" r="2.5" />
          <circle cx="8" cy="12" r="2.5" />
          <circle cx="14" cy="17" r="2.5" />
        </svg>
      </button>
    </header>
  );
}

const styles = {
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
    _focusVisible: focusRing,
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
    _focusVisible: focusRing,
  }),
};
