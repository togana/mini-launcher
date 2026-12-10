import { For, Show } from "solid-js";
import { css, cva } from "../../../styled-system/css";
import { Glyph } from "../../ui/glyph";
import { footerBar, lead, name, row as rowStyle, tabular, truncate } from "../../ui/styles";
import type { SettingsController } from "./create-settings";
import { ChoiceValue, ShortcutValue } from "./setting-value";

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
