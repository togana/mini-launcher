import { createSignal, Show } from "solid-js";
import { css, cva } from "../styled-system/css";
import { footerBar, tabular, truncate } from "./styles";
import { ago } from "./ui";
import type { Item, PreviewContent } from "./wails";

export type Shown = { content: PreviewContent; item: Item };

export function Preview(props: { shown: Shown | null; visible: boolean; ref: (el: HTMLElement) => void }) {
  const source = () => {
    const shown = props.shown;
    if (!shown) return "";
    return [shown.content.left, shown.item.time ? ago(shown.item.time) : ""].filter(Boolean).join("、");
  };

  return (
    <section id="preview" aria-label="プレビュー" class={[styles.section, { [styles.hidden]: !props.visible }]}>
      <div ref={props.ref} id="preview-body" class={styles.body({ image: !!props.shown?.content.image })}>
        <Show
          when={props.shown?.content.image}
          fallback={
            <Show when={props.shown?.content.text !== undefined}>
              <pre class={styles.text}>{props.shown!.content.text}</pre>
            </Show>
          }
        >
          {(src) => <DecodedImage src={src()} />}
        </Show>
      </div>
      <p id="preview-meta" class={footerBar}>
        <span id="meta-source" class={truncate}>{source()}</span>
        <span id="meta-size" class={tabular}>{props.shown?.content.right ?? ""}</span>
      </p>
    </section>
  );
}

function DecodedImage(props: { src: string }) {
  const [ready, setReady] = createSignal(false);
  return (
    <img
      ref={(el) => {
        el.decode().then(() => setReady(true), () => {});
      }}
      src={props.src}
      alt=""
      draggable={false}
      decoding="async"
      hidden={!ready()}
      class={styles.image}
      onError={(event) => event.currentTarget.remove()}
    />
  );
}

const styles = {
  section: css({
    display: "grid",
    gridTemplateRows: "minmax(0, 1fr) auto",
    minWidth: 0,
    minHeight: 0,
    borderLeft: "1px solid {colors.hairline}",
  }),
  hidden: css({ display: "none" }),
  body: cva({
    base: { minHeight: 0, overflow: "auto" },
    variants: { image: { true: { display: "grid", placeItems: "center", p: "gutter", overflow: "hidden" } } },
  }),
  text: css({
    m: 0,
    py: "14px",
    px: "gutter",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    font: '12px/1.6 ui-monospace, "SF Mono", Menlo, "Noto Sans Mono CJK JP", monospace',
    tabSize: 4,
    WebkitUserSelect: "text",
    userSelect: "text",
    cursor: "text",
  }),
  image: css({
    maxWidth: "100%",
    maxHeight: "100%",
    minHeight: 0,
    objectFit: "contain",
    borderRadius: "4px",
    bg: "raised",
    boxShadow: "0 0 0 0.5px {colors.hairline}, 0 2px 10px rgba(0, 0, 0, 0.16)",
  }),
};
