import { css } from "../styled-system/css";
import { styled } from "../styled-system/jsx";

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

export const Kbd = styled("kbd", {
  base: {
    display: "inline-grid",
    placeItems: "center",
    minWidth: "20px",
    height: "18px",
    px: "5px",
    borderRadius: "4px",
    bg: "select",
    color: "ink",
    font: "inherit",
    fontSize: "11px",
  },
});

export function Hint(props: { kbd: string; label: string; last?: boolean }) {
  return (
    <span class={css({ display: "inline-flex", alignItems: "center", gap: "6px" }, props.last && { ml: "auto" })}>
      <Kbd>{props.kbd}</Kbd>
      {props.label}
    </span>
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
