import { Show, For } from "solid-js";
import { css, cva } from "../../../styled-system/css";
import { styled } from "../../../styled-system/jsx";
import type { SettingsController } from "./create-settings";
import { labelOf, neighbour, type ChoiceRow, type ShortcutRow } from "./rows";

// 設定の行の右側に出る値（ショートカットのキー、件数や期間の ‹ 値 ›）。
function Keycaps(props: { keys: string[] }) {
  return (
    <span class={styles.keys}>
      <For each={props.keys}>{(key) => <kbd>{key}</kbd>}</For>
    </span>
  );
}

export function ShortcutValue(props: { row: ShortcutRow; settings: SettingsController; selected: boolean }) {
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

export function ChoiceValue(props: { row: ChoiceRow; settings: SettingsController; selected: boolean }) {
  const waiting = () => props.settings.pending()?.row.id === props.row.id;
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
};
