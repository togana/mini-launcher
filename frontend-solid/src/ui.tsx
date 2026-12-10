import { For } from "solid-js";
import { css } from "../styled-system/css";

export const GLYPH_SETTINGS =
  "M4 7h9.5M18.5 7H20M4 12h1.5M10.5 12H20M4 17h7.5M16.5 17H20" +
  "M18.5 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" +
  "M10.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" +
  "M16.5 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z";

export function Glyph(props: { path?: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={props.size ?? 18}
      height={props.size ?? 18}
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={props.path ?? ""} />
    </svg>
  );
}

export function Hint(props: { kbd: string; label: string; last?: boolean }) {
  return (
    <span class={[hint, props.last && last]}>
      <kbd>{props.kbd}</kbd>
      {props.label}
    </span>
  );
}

export type HintSpec = { kbd: string; label: string };

export function Hints(props: { hints: HintSpec[]; escape: string; flash?: string }) {
  return (
    <footer id="hints" class={footer}>
      {props.flash ? (
        props.flash
      ) : (
        <>
          <For each={props.hints}>{(h) => <Hint kbd={h.kbd} label={h.label} />}</For>
          <Hint kbd="esc" label={props.escape} last />
        </>
      )}
    </footer>
  );
}

export function ago(time: string) {
  const then = Date.parse(time);
  const seconds = Math.max(0, (Date.now() - then) / 1000);
  if (seconds < 60) return "たった今";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}時間前`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}日前`;
  const date = new Date(then);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

const hint = css({ display: "inline-flex", alignItems: "center", gap: "6px" });
const last = css({ ml: "auto" });
const footer = css({
  display: "flex",
  alignItems: "center",
  gap: "18px",
  px: "gutter",
  borderTop: "1px solid {colors.hairline}",
  color: "ink2",
  fontSize: "11.5px",
  whiteSpace: "nowrap",
});
