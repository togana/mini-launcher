import { For } from "solid-js";
import { css, cva } from "../../../styled-system/css";
import { Glyph } from "../../ui/glyph";
import { Hints } from "../../ui/hints";
import { focusRing } from "../../ui/styles";
import { COLORS, createEditor, SIZES, TOOLS } from "./create-editor";
import { FONT_FAMILY, FONT_WEIGHT, LINE_HEIGHT, OUTLINE, outlineOf } from "./shapes";

// 上の帯・下のキー案内・画像のまわりの余白。ウィンドウの大きさを決める config.go の値と同じにする。
const TOOLBAR = 48;
const FOOTER = 30;
const PADDING = 16;

const GLYPH_UNDO = "M8.5 6 4.5 10l4 4M4.5 10H14a5 5 0 0 1 0 10h-3";
const GLYPH_REDO = "M15.5 6l4 4-4 4M19.5 10H10a5 5 0 0 0 0 10h3";

// 入力中の文字の縁取り。確定すると canvas が線で縁を描くので、ここでは影を8方向に置いて似せる。
const outline = (width: number, color: string) =>
  [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]
    .map(([x, y]) => `${x * width}px ${y * width}px 0 ${color}`)
    .join(", ");

// スクリーンショットに注釈を入れる画面。状態と操作は createEditor が持ち、ここは並べるだけ。
export function Editor() {
  const editor = createEditor();

  // 画像は等倍（Retina なら 2 ピクセルを 1px）で出す。ウィンドウに収まらないときだけ縮める。
  const frameStyle = () => {
    const shot = editor.shot();
    if (!shot) return {};
    const ratio = shot.width / shot.height;
    return {
      "aspect-ratio": `${shot.width} / ${shot.height}`,
      width: `min(${shot.width / (shot.scale || 1)}px, 100vw - ${2 * PADDING}px, (100vh - ${TOOLBAR + FOOTER + 2 * PADDING}px) * ${ratio})`,
    };
  };

  const inputStyle = () => {
    const at = editor.editing();
    const shot = editor.shot();
    if (!at || !shot) return {};
    const px = at.size * at.zoom;
    const box = editor.inputBox(at);
    return {
      left: `${(at.x / shot.width) * 100}%`,
      top: `${(at.y / shot.height) * 100}%`,
      width: `${box.width}px`,
      height: `${box.height}px`,
      color: at.color,
      font: `${FONT_WEIGHT} ${px}px/${LINE_HEIGHT} ${FONT_FAMILY}`,
      "text-shadow": outline(px * OUTLINE, outlineOf(at.color)),
    };
  };

  return (
    <div class={styles.shell}>
      <header id="toolbar" class={styles.toolbar}>
        <div role="group" aria-label="道具" class={styles.group}>
          <For each={TOOLS}>
            {(tool) => (
              <button
                type="button"
                id={"tool-" + tool.id}
                class={styles.tool}
                tabindex="-1"
                aria-label={tool.label}
                aria-pressed={editor.tool() === tool.id ? "true" : "false"}
                title={`${tool.label}（${tool.key}）`}
                onClick={() => editor.setTool(tool.id)}
              >
                <Glyph path={tool.glyph} />
                <span class={styles.key} aria-hidden="true">{tool.key}</span>
              </button>
            )}
          </For>
        </div>
        <div role="group" aria-label="色" class={styles.group}>
          <For each={COLORS}>
            {(color, i) => (
              <button
                type="button"
                id={"color-" + (i() + 1)}
                class={styles.swatch}
                tabindex="-1"
                aria-label={color.name}
                aria-pressed={editor.color() === color.value ? "true" : "false"}
                title={`${color.name}（${i() + 1}）`}
                style={{ "background-color": color.value }}
                onClick={() => editor.setColor(color.value)}
              />
            )}
          </For>
        </div>
        <div role="group" aria-label="太さ" class={styles.group}>
          <For each={SIZES}>
            {(size, i) => (
              <button
                type="button"
                id={"size-" + (i() + 1)}
                class={styles.tool}
                tabindex="-1"
                aria-label={size.name}
                aria-pressed={editor.size() === i() ? "true" : "false"}
                title={`太さ・文字の大きさ: ${size.name}`}
                onClick={() => editor.setSize(i())}
              >
                <span class={styles.dot} style={{ width: `${size.stroke + 3}px`, height: `${size.stroke + 3}px` }} />
              </button>
            )}
          </For>
        </div>
        <div role="group" aria-label="やり直し" class={styles.group}>
          <button
            type="button"
            id="undo"
            class={styles.tool}
            tabindex="-1"
            aria-label="取り消す"
            title="取り消す（⌘Z）"
            disabled={!editor.canUndo()}
            onClick={() => editor.undo()}
          >
            <Glyph path={GLYPH_UNDO} />
          </button>
          <button
            type="button"
            id="redo"
            class={styles.tool}
            tabindex="-1"
            aria-label="やり直す"
            title="やり直す（⇧⌘Z）"
            disabled={!editor.canRedo()}
            onClick={() => editor.redo()}
          >
            <Glyph path={GLYPH_REDO} />
          </button>
        </div>
        <button type="button" id="copy" class={styles.copy} tabindex="-1" title="コピーして閉じる（↵ または ⌘C）" onClick={() => editor.copy()}>
          コピー
        </button>
      </header>

      <main id="stage" class={styles.stage}>
        {/* マウスは、canvas だけでなく、その上に重なる入力欄も含めて追う（打ち終えたときに、マウスの下の文字が分かるように）。 */}
        <div
          id="frame"
          class={[styles.frame, { [styles.hidden]: !editor.shot() }]}
          style={frameStyle()}
          onPointerMove={editor.pointermove}
          onPointerLeave={editor.leave}
        >
          <img ref={editor.bindImage} id="shot" alt="スクリーンショット" draggable={false} class={styles.layer} />
          <canvas
            ref={editor.bindCanvas}
            id="canvas"
            class={[styles.layer, styles.canvas({ pointer: editor.pointer() })]}
            width={editor.shot()?.width ?? 1}
            height={editor.shot()?.height ?? 1}
            onPointerDown={editor.pointerdown}
            onPointerUp={editor.pointerup}
            onPointerCancel={editor.cancelDrag}
            onDblClick={editor.dblclick}
          />
          <textarea
            ref={editor.bindInput}
            id="text-input"
            class={[styles.input, { [styles.hidden]: !editor.editing() }]}
            style={inputStyle()}
            aria-label="テキスト"
            rows="1"
            wrap="off"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck={false}
            onBeforeInput={editor.beforeinput}
            onInput={editor.input}
          />
        </div>
      </main>

      <Hints hints={editor.hints().list} escape={editor.hints().escape} flash={editor.flashText()} />
    </div>
  );
}

const pressed = { bg: "select", color: "ink" } as const;

const styles = {
  // 下の案内が長くても、画像の位置が動かないよう、列の幅はウィンドウに合わせる（はみ出した案内は切る）。
  shell: css({
    display: "grid",
    gridTemplateRows: `${TOOLBAR}px minmax(0, 1fr) ${FOOTER}px`,
    gridTemplateColumns: "minmax(0, 1fr)",
    height: "100%",
    overflow: "hidden",
  }),
  hidden: css({ display: "none" }),
  // 帯の空いているところをつかむと、ウィンドウを動かせる。
  toolbar: css({
    display: "flex",
    alignItems: "center",
    gap: "14px",
    px: "12px",
    borderBottom: "1px solid {colors.hairline}",
    "--wails-draggable": "drag",
  }),
  group: css({ display: "flex", alignItems: "center", gap: "2px", "--wails-draggable": "no-drag" }),
  tool: css({
    position: "relative",
    display: "grid",
    placeItems: "center",
    w: "34px",
    h: "30px",
    p: 0,
    border: 0,
    borderRadius: "6px",
    bg: "transparent",
    color: "ink2",
    cursor: "default",
    _hover: { bg: "select" },
    _pressed: pressed,
    _disabled: { opacity: 0.35, _hover: { bg: "transparent" } },
    _focusVisible: focusRing,
  }),
  key: css({ position: "absolute", right: "3px", bottom: "1px", fontSize: "8.5px", fontWeight: 600, color: "ink3" }),
  swatch: css({
    w: "18px",
    h: "18px",
    mx: "3px",
    p: 0,
    border: 0,
    borderRadius: "50%",
    // 黒と白の丸が、暗い帯・明るい帯に溶けないようにする。
    boxShadow: "inset 0 0 0 1px rgba(128, 128, 128, 0.55)",
    cursor: "default",
    _pressed: { outline: "2px solid {colors.ink}", outlineOffset: "2px" },
  }),
  dot: css({ display: "block", borderRadius: "50%", bg: "currentColor" }),
  copy: css({
    ml: "auto",
    h: "28px",
    px: "14px",
    border: 0,
    borderRadius: "6px",
    bg: "accent",
    color: "#ffffff",
    font: "inherit",
    fontSize: "13px",
    fontWeight: 600,
    cursor: "default",
    "--wails-draggable": "no-drag",
    _hover: { filter: "brightness(1.08)" },
    _focusVisible: focusRing,
  }),
  stage: css({ display: "grid", placeItems: "center", minWidth: 0, minHeight: 0, overflow: "hidden", bg: "select" }),
  frame: css({ position: "relative", boxShadow: "0 0 0 0.5px {colors.hairline}, 0 2px 12px rgba(0, 0, 0, 0.2)" }),
  layer: css({ position: "absolute", inset: 0, display: "block", w: "100%", h: "100%" }),
  canvas: cva({
    base: { touchAction: "none" },
    // 図形の上では動かせることを、つまみの上では形を変えられることをカーソルで示す。
    variants: {
      pointer: {
        draw: { cursor: "crosshair" },
        text: { cursor: "text" },
        move: { cursor: "move" },
        grab: { cursor: "grab" },
        nwse: { cursor: "nwse-resize" },
        nesw: { cursor: "nesw-resize" },
      },
    },
  }),
  input: css({
    position: "absolute",
    m: 0,
    p: 0,
    border: 0,
    borderRadius: 0,
    bg: "transparent",
    outline: "1px dashed {colors.accent}",
    outlineOffset: "4px",
    resize: "none",
    overflow: "hidden",
    whiteSpace: "pre",
    caretColor: "currentColor",
    WebkitUserSelect: "text",
    userSelect: "text",
    cursor: "text",
  }),
};
