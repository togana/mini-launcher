import { createMemo, createSignal, flush, onSettled } from "solid-js";
import { api, errorText, on, type EditorShot } from "../../api/wails";
import type { HintSpec } from "../../ui/hints";
import { drawShape, hits, LINE_HEIGHT, moved, textWidth, type Shape } from "./shapes";

export type Tool = "arrow" | "rect" | "text";

export const TOOLS: { id: Tool; label: string; key: string; glyph: string }[] = [
  { id: "arrow", label: "矢印", key: "A", glyph: "M5 19 19 5M9.5 5H19v9.5" },
  { id: "rect", label: "囲い", key: "R", glyph: "M4.5 6.5h15v11h-15z" },
  { id: "text", label: "テキスト", key: "T", glyph: "M5.5 7V5h13v2M12 5v14M9.5 19h5" },
];

export const COLORS = [
  { name: "赤", value: "#ff3b30" },
  { name: "黄", value: "#ffcc00" },
  { name: "緑", value: "#34c759" },
  { name: "青", value: "#0a84ff" },
  { name: "黒", value: "#1b1c1f" },
  { name: "白", value: "#ffffff" },
];

// 線の太さと文字の大きさ。注釈の画面に見えている大きさ（px）で持ち、画像のピクセルには表示の倍率で割って直す。
// 縮めて出している大きな画像でも、画面で選んだとおりの太さに見える。
export const SIZES = [
  { name: "小", stroke: 3, font: 16 },
  { name: "中", stroke: 5, font: 24 },
  { name: "大", stroke: 8, font: 36 },
];

// 入力中のテキスト。x・y は画像のピクセルでの左上、zoom は表示の倍率（画面の px ÷ 画像のピクセル）。
type Editing = { x: number; y: number; zoom: number };

// つかんで動かしている図形。x・y はつかんだ場所、to は動かした先（まだ動かしていなければ null）。
type Drag = { index: number; from: Shape; x: number; y: number; to: Shape | null };

// 図形をつかめる、線からの距離（画面の px）。
const GRAB = 6;
// これより動かすまでは、押しただけとみなす（画面の px）。
const NUDGE = 3;
// 動かしている間、つかんだ場所を画像の端からこれだけ内側にとどめる（画面の px）。
// つかんだ場所の近くは必ず見えているので、外に出しきって見失うことがない。
const EDGE = 16;

// ウィンドウが隠れていると描画が止まるので、待ち時間には上限をつける。
const painted = () =>
  Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise((resolve) => setTimeout(resolve, 120)),
  ]);
const within = <T,>(promise: Promise<T>, ms: number) =>
  Promise.race([promise.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);

export type Editor = ReturnType<typeof createEditor>;

// スクリーンショットに注釈を入れる画面の状態と操作。
export function createEditor() {
  let canvas!: HTMLCanvasElement;
  let image!: HTMLImageElement;
  let input!: HTMLTextAreaElement;

  const [shot, setShot] = createSignal<EditorShot | null>(null);
  const [tool, setTool] = createSignal<Tool>("arrow");
  const [color, setColor] = createSignal(COLORS[0].value);
  const [size, setSize] = createSignal(1);
  const [shapes, setShapes] = createSignal<Shape[]>([]);
  // 取り消しで戻る先と、やり直しで進む先。図形の一覧を、変えるたびに丸ごと残す。
  const [past, setPast] = createSignal<Shape[][]>([]);
  const [future, setFuture] = createSignal<Shape[][]>([]);
  // マウスが、つかめる図形の上にある。
  const [over, setOver] = createSignal(false);
  const [editing, setEditing] = createSignal<Editing | null>(null);
  const [typed, setTyped] = createSignal("");
  const [flashText, setFlashText] = createSignal("");

  // ドラッグ中の、まだ確定していない図形。
  let draft: Shape | null = null;
  let draftZoom = 1;
  let drag: Drag | null = null;
  let frame = 0;
  let openSeq = 0;
  // Go に閉じてもらった（閉じてもらう途中の）画像の番号。
  let closedToken = -1;
  let busy = false;
  // 送っている最中のコピー。閉じるか次の画像が来るかして手放したら null に戻す。
  let sending: AbortController | null = null;
  let flashTimer = 0;

  // 入力中の文字の、画面上の大きさ（px）。
  const fontPx = () => SIZES[size()].font;

  function flash(message: string) {
    setFlashText(message);
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => setFlashText(""), 4000);
  }

  function clearFlash() {
    clearTimeout(flashTimer);
    setFlashText("");
  }

  // 送っている最中のコピーを手放す。あとで結果が返ってきても、もう何もしない。
  function release() {
    sending = null;
    busy = false;
  }

  function redraw() {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const held = drag;
    shapes().forEach((shape, i) => drawShape(ctx, held?.to && i === held.index ? held.to : shape));
    if (draft) drawShape(ctx, draft);
  }

  function redrawSoon() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(redraw);
  }

  function setAll(next: Shape[], before: Shape[][], after: Shape[][]) {
    draft = null;
    drag = null;
    setShapes(next);
    setPast(before);
    setFuture(after);
    flush();
    redraw();
  }

  const reset = () => setAll([], [], []);
  const change = (next: Shape[]) => setAll(next, [...past(), shapes()], []);
  const add = (shape: Shape) => change([...shapes(), shape]);

  function undo() {
    const list = past();
    if (list.length) setAll(list[list.length - 1], list.slice(0, -1), [...future(), shapes()]);
  }

  function redo() {
    const list = future();
    if (list.length) setAll(list[list.length - 1], [...past(), shapes()], list.slice(0, -1));
  }

  function toImage(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const zoom = rect.width / canvas.width;
    return { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom, zoom };
  }

  // その場所にある図形（重なっていれば、手前のもの）。なければ -1。
  function shapeAt(point: { x: number; y: number; zoom: number }) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return -1;
    const list = shapes();
    for (let i = list.length - 1; i >= 0; i--) {
      if (hits(ctx, list[i], point.x, point.y, GRAB / point.zoom)) return i;
    }
    return -1;
  }

  function startText(point: { x: number; y: number; zoom: number }) {
    // 押した場所が、1行目の縦の中央になるように置く。
    setEditing({ x: point.x, y: point.y - (fontPx() * LINE_HEIGHT) / 2 / point.zoom, zoom: point.zoom });
    setTyped("");
    flush();
    input.value = "";
    input.focus();
  }

  function commitText() {
    const at = editing();
    if (!at) return;
    const text = input.value.replace(/\s+$/, "");
    setEditing(null);
    flush();
    if (text.trim()) add({ kind: "text", x: at.x, y: at.y, text, color: color(), size: fontPx() / at.zoom });
  }

  function cancelText() {
    setEditing(null);
    flush();
  }

  // 入力欄の大きさ（画面の px）。打った文字に合わせて広げる。
  const inputBox = createMemo(() => {
    const at = editing();
    const ctx = at && canvas.getContext("2d");
    if (!at || !ctx) return { width: 0, height: 0 };
    const px = fontPx();
    const lines = typed().split("\n").length;
    // 幅は、画面に出ている大きさの文字で測る（システムのフォントは、大きさによって字間が変わる）。
    return { width: textWidth(ctx, typed(), px) + px, height: lines * px * LINE_HEIGHT };
  });

  function pointerdown(event: PointerEvent) {
    if (event.button !== 0 || !shot() || busy) return;
    commitText();
    const point = toImage(event);
    // 図形の上で押したら、新しく描かずに、その図形を動かす。
    const index = shapeAt(point);
    if (index >= 0) {
      drag = { index, from: shapes()[index], x: point.x, y: point.y, to: null };
      setOver(true);
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    if (tool() === "text") {
      startText(point);
      return;
    }
    const width = SIZES[size()].stroke / point.zoom;
    draftZoom = point.zoom;
    draft =
      tool() === "arrow"
        ? { kind: "arrow", x1: point.x, y1: point.y, x2: point.x, y2: point.y, color: color(), width }
        : { kind: "rect", x: point.x, y: point.y, w: 0, h: 0, color: color(), width };
    canvas.setPointerCapture(event.pointerId);
  }

  function pointermove(event: PointerEvent) {
    const point = toImage(event);
    if (drag) {
      // はじめから端にある図形は、つかんだ場所より外へ行かないようにするだけで、内側へは飛ばさない。
      const inset = EDGE / point.zoom;
      const keep = (value: number, start: number, size: number) =>
        Math.min(Math.max(value, Math.min(inset, start)), Math.max(size - inset, start));
      const dx = keep(point.x, drag.x, canvas.width) - drag.x;
      const dy = keep(point.y, drag.y, canvas.height) - drag.y;
      if (!drag.to && Math.hypot(dx, dy) * point.zoom < NUDGE) return;
      drag.to = moved(drag.from, dx, dy);
      redrawSoon();
      return;
    }
    if (!draft) {
      setOver(event.buttons === 0 && !busy && shapeAt(point) >= 0);
      return;
    }
    if (draft.kind === "arrow") draft = { ...draft, x2: point.x, y2: point.y };
    else if (draft.kind === "rect") draft = { ...draft, w: point.x - draft.x, h: point.y - draft.y };
    redrawSoon();
  }

  function pointerup() {
    if (drag) {
      const { index, to } = drag;
      drag = null;
      cancelAnimationFrame(frame);
      if (to) change(shapes().map((shape, i) => (i === index ? to : shape)));
      return;
    }
    const shape = draft;
    if (!shape) return;
    draft = null;
    cancelAnimationFrame(frame);
    // 押してすぐ離しただけのものは、図形にしない。
    const extent =
      shape.kind === "arrow"
        ? Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1)
        : shape.kind === "rect"
          ? Math.max(Math.abs(shape.w), Math.abs(shape.h))
          : 0;
    if (extent * draftZoom >= 4) add(shape);
    else redraw();
  }

  // 描いている途中・動かしている途中のものをやめて、元に戻す。
  function cancelDraft() {
    draft = null;
    drag = null;
    cancelAnimationFrame(frame);
    redraw();
  }

  // 閉じる。WebView は隠れている間は描き直さないので、空にしてから隠してもらう
  // （そうしないと、次に開いた瞬間に前の画像が一瞬見える）。
  async function close() {
    const current = shot();
    if (!current) return closeUnseen();
    openSeq++;
    closedToken = current.token;
    // 閉じたあとでクリップボードが変わらないように、送っている最中のコピーはやめる。
    sending?.abort();
    release();
    setEditing(null);
    setShot(null);
    setOver(false);
    reset();
    image.removeAttribute("src");
    clearFlash();
    flush();
    await painted();
    api.editorClose(current.token).catch(console.error);
  }

  // 画像を受け取れていないのに、ウィンドウが出ているとき（Go は、画面の知らせがなくても少し待つと出す）。
  // Go がいま出している画像を聞いて、それを閉じてもらう。
  async function closeUnseen() {
    const seq = openSeq;
    const current = await api.editorShot().catch(console.error);
    // 聞いている間に画像が届いていたら、それは閉じない。
    if (!current || seq !== openSeq || current.token === closedToken) return;
    closedToken = current.token;
    api.editorClose(current.token).catch(console.error);
  }

  async function open(next: EditorShot) {
    const seq = ++openSeq;
    // 前の画像のコピーは、送り終えるまで続けさせる。その結果（失敗の理由も）は、この画像には出さない。
    release();
    clearFlash();
    setEditing(null);
    setShot(next);
    setOver(false);
    reset();
    image.src = next.url;
    await within(image.decode(), 1500);
    if (seq !== openSeq) return;
    await painted();
    if (seq === openSeq) api.editorReady(next.token).catch(console.error);
  }

  // 注釈を焼き込んだ画像をクリップボードに入れて、閉じる。
  async function copy() {
    const current = shot();
    if (!current || busy) return;
    commitText();
    busy = true;
    const mine = (sending = new AbortController());
    let failure: { reason: unknown } | null = null;
    try {
      const out = document.createElement("canvas");
      out.width = current.width;
      out.height = current.height;
      const ctx = out.getContext("2d")!;
      ctx.drawImage(image, 0, 0, out.width, out.height);
      for (const shape of shapes()) drawShape(ctx, shape);
      const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("画像を作れませんでした。");
      await api.copyImage(blob, mine.signal);
    } catch (err) {
      failure = { reason: err };
    }
    // 待っている間に閉じたか、次の画像に替わっていたら、ここで終わる。
    if (sending !== mine) return;
    release();
    if (failure) flash(errorText(failure.reason));
    else await close();
  }

  function textKeydown(event: KeyboardEvent) {
    // 日本語入力の変換中は、Enter と Esc を IME に任せる（WebKit は確定の Enter で isComposing が false になる）。
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") cancelText();
    else if (event.key === "Enter" && !event.shiftKey) commitText();
    else return;
    event.preventDefault();
  }

  function keydown(event: KeyboardEvent) {
    const command = event.metaKey && !event.ctrlKey && !event.altKey;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    if (!shot()) {
      // 画像を受け取れていなくても、esc では閉じられるようにする。
      if (plain && event.key === "Escape") {
        event.preventDefault();
        close();
      }
      return;
    }
    if (editing()) {
      textKeydown(event);
      return;
    }
    const picked = TOOLS.find((t) => "Key" + t.key === event.code);
    const digit = /^Digit[1-9]$/.test(event.code) ? Number(event.code.slice(5)) - 1 : -1;
    if (command && event.code === "KeyC") copy();
    else if (command && event.code === "KeyZ") event.shiftKey ? redo() : undo();
    else if (plain && !event.shiftKey && event.key === "Enter") {
      if (!event.repeat) copy();
    } else if (plain && event.key === "Escape") draft || drag ? cancelDraft() : close();
    else if (plain && (event.key === "Backspace" || event.key === "Delete")) undo();
    else if (plain && !event.shiftKey && picked) setTool(picked.id);
    else if (plain && !event.shiftKey && COLORS[digit]) setColor(COLORS[digit].value);
    else return;
    event.preventDefault();
  }

  const hints = createMemo((): { list: HintSpec[]; escape: string } => {
    if (editing()) {
      return { list: [{ kbd: "↵", label: "確定" }, { kbd: "⇧↵", label: "改行" }], escape: "入力をやめる" };
    }
    const list: HintSpec[] = [{ kbd: "↵", label: "コピーして閉じる" }];
    if (past().length) list.push({ kbd: "⌘Z", label: "取り消す" });
    if (over()) list.push({ kbd: "ドラッグ", label: "動かす" });
    return { list, escape: "閉じる" };
  });

  onSettled(() => {
    api.editorShot().then((current) => current && open(current), console.error);
    const offs = [on("shot", (next: EditorShot) => open(next)), on("editor-close", () => close())];
    const listeners: [EventTarget, string, (event: any) => void][] = [
      [document, "keydown", keydown],
      // 入力欄のほかを押しても、入力欄からフォーカスを外さない。
      [
        document,
        "mousedown",
        (event: MouseEvent) => {
          if (event.target !== input) event.preventDefault();
        },
      ],
      // ⌘C がメニューの「コピー」として届いたとき。
      [
        document,
        "copy",
        (event: ClipboardEvent) => {
          if (editing() || !shot()) return;
          event.preventDefault();
          copy();
        },
      ],
    ];
    for (const [target, type, handler] of listeners) target.addEventListener(type, handler);
    return () => {
      offs.forEach((off) => off());
      for (const [target, type, handler] of listeners) target.removeEventListener(type, handler);
    };
  });

  return {
    shot,
    tool,
    color,
    size,
    shapes,
    canUndo: () => past().length > 0,
    canRedo: () => future().length > 0,
    over,
    leave: () => setOver(false),
    editing,
    typed,
    flashText,
    hints,
    fontPx,
    inputBox,
    setTool,
    setColor,
    setSize,
    undo,
    redo,
    copy,
    close,
    pointerdown,
    pointermove,
    pointerup,
    cancelDraft,
    commitText,
    input: () => setTyped(input.value),
    bindCanvas: (el: HTMLCanvasElement) => (canvas = el),
    bindImage: (el: HTMLImageElement) => (image = el),
    bindInput: (el: HTMLTextAreaElement) => (input = el),
  };
}
