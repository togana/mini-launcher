import { createSignal, For, Show } from "solid-js";
import { css } from "../../../styled-system/css";
import type { Item } from "../../api/wails";
import { keyOf } from "./create-launcher";
import { ago } from "../../ui/format";
import { Glyph } from "../../ui/glyph";
import * as row from "../../ui/styles";

export function ResultList(props: {
  items: Item[];
  selected: number;
  now: number;
  compact: boolean;
  hidden: boolean;
  ref: (el: HTMLUListElement) => void;
  onHover: (event: MouseEvent, index: number) => void;
  onPick: (index: number) => void;
}) {
  return (
    <ul ref={props.ref} id="list" role="listbox" aria-label="検索結果" class={[row.list, { [hidden]: props.hidden }]}>
      <For each={props.items} keyed={keyOf}>
        {(item, index) => (
          <li
            id={"row-" + index()}
            data-index={index()}
            role="option"
            aria-selected={index() === props.selected ? "true" : "false"}
            class={row.row}
            onMouseMove={(event) => props.onHover(event, index())}
            onClick={() => props.onPick(index())}
          >
            <span class={row.lead}>
              <Show
                when={item().icon || item().thumb}
                fallback={<Show when={item().glyph}>{(path) => <Glyph path={path()} />}</Show>}
              >
                {(src) => <RowImage src={src()} icon={!!item().icon} />}
              </Show>
            </span>
            <span class={row.name({ compact: props.compact })}>{item().title}</span>
            <Show when={item().subtitle}>
              <span class={row.sub}>{item().subtitle}</span>
            </Show>
            <Show when={item().time}>{(time) => <time class={row.when}>{ago(time(), props.now)}</time>}</Show>
          </li>
        )}
      </For>
    </ul>
  );
}

// 読めなかった画像は出さない。行は使い回すので、要素を消すのではなく、読めなかった URL を覚えておく。
function RowImage(props: { src: string; icon: boolean }) {
  const [failed, setFailed] = createSignal("");
  return (
    <Show when={failed() !== props.src}>
      <img
        src={props.src}
        alt=""
        draggable={false}
        decoding="async"
        class={props.icon ? row.icon : row.thumb}
        onError={() => setFailed(props.src)}
      />
    </Show>
  );
}

export function EmptyMessage(props: { text: string }) {
  return (
    <p id="empty" class={empty}>
      {props.text}
    </p>
  );
}

const hidden = css({ display: "none!" });
const empty = css({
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
});
