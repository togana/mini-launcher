import { For } from "solid-js";
import { css } from "../../styled-system/css";

export type HintSpec = { kbd: string; label: string };

function Hint(props: { kbd: string; label: string; last?: boolean }) {
  return (
    <span class={[hint, props.last && last]}>
      <kbd>{props.kbd}</kbd>
      {props.label}
    </span>
  );
}

// 画面下のキー案内。flash があるときは、案内の代わりにその文を出す。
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
