import { Show } from "solid-js";
import { css, cva } from "../../../styled-system/css";
import { footerBar, hidden, tabular, truncate } from "../../ui/styles";
import { ago } from "../../ui/format";
import type { Shown } from "./create-launcher";

export function Preview(props: { shown?: Shown; visible: boolean; ref: (el: HTMLElement) => void }) {
  const source = () => {
    const shown = props.shown;
    if (!shown) return "";
    return [shown.content.left, shown.item.time ? ago(shown.item.time) : ""].filter(Boolean).join("、");
  };

  return (
    <section id="preview" aria-label="プレビュー" class={[styles.section, { [hidden]: !props.visible }]}>
      <div ref={props.ref} id="preview-body" class={styles.body({ image: !!props.shown?.content.image })}>
        {/* keyed にして、画像が変わるたびに img を作り直す。使い回すと、次の画像を読み終わるまで前の画像が残る。 */}
        <Show
          when={props.shown?.content.image}
          keyed
          fallback={
            <Show when={props.shown?.content.text !== undefined}>
              <pre class={styles.text}>{props.shown!.content.text}</pre>
            </Show>
          }
        >
          {(src) => <PreviewImage src={src} />}
        </Show>
      </div>
      <p id="preview-meta" class={footerBar}>
        <span id="meta-source" class={truncate}>{source()}</span>
        <span id="meta-size" class={tabular}>{props.shown?.content.right ?? ""}</span>
      </p>
    </section>
  );
}

// 空の枠が一瞬見えないように、描ける用意（decode）ができるまで隠しておく。読めない画像は、隠したままにする。
// decode() は、src が入る前に呼ぶと断られるので、読み終わってから呼ぶ。
// draggable は、false でなく文字で渡す（Solid は、false なら属性ごと消す）。
function PreviewImage(props: { src: string }) {
  function show(event: { currentTarget: HTMLImageElement }) {
    const image = event.currentTarget;
    const reveal = () => (image.hidden = false);
    image.decode().then(reveal, reveal);
  }

  return (
    <img
      src={props.src}
      alt=""
      draggable="false"
      decoding="async"
      hidden
      class={styles.image}
      onLoad={show}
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
