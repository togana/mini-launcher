import { createMemo, createSignal, flush, onSettled } from "solid-js";
import { api, errorText, on, type EditorShot } from "../../api/wails";
import type { HintSpec } from "../../ui/hints";
import { backslash, drawHandles, drawSelection, drawShape, handleAt, handlesOf, hits, LINE_HEIGHT, moved, reshaped, textWidth, type Handle, type Shape } from "./shapes";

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

// ⌘+ / ⌘− で1段ずつ変える、文字の大きさ（画面の px）。帯の3つ（16・24・36）も、この中にある。
export const FONT_STEPS = [12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 56, 64, 72, 96];

const SIZE_HINT: HintSpec = { kbd: "⌘+ ⌘−", label: "大きさ" };

// 画面の px で now の文字を、1段大きく（step が 1）・小さく（-1）した大きさ。端まで来たら、それ以上は変えない。
// 段の間の大きさ（縮めて出している画像で置いたものなど）からは、すぐ隣の段へ移る。
export function steppedFont(now: number, step: 1 | -1) {
  if (step > 0) return FONT_STEPS.find((px) => px > now + 0.5) ?? Math.max(now, FONT_STEPS[FONT_STEPS.length - 1]);
  return [...FONT_STEPS].reverse().find((px) => px < now - 0.5) ?? Math.min(now, FONT_STEPS[0]);
}

// 入力中のテキスト。x・y は画像のピクセルでの左上、zoom は表示の倍率（画面の px ÷ 画像のピクセル）。
// size は画像のピクセルでの文字の大きさ。index は打ち直している置いたテキストの番号（新しく打っているなら null）。
type Editing = { x: number; y: number; zoom: number; color: string; size: number; index: number | null };

// つかめる場所。handle がなければ図形ごと、あればそのつまみ。
type Grab = { index: number; handle: Handle | null };

// つかんでいる図形。x・y はつかんだ場所、to は動かした先や変えた形（まだ動かしていなければ null）。
type Drag = Grab & { from: Shape; x: number; y: number; zoom: number; to: Shape | null };

// 図形をつかめる、線からの距離（画面の px）。
const GRAB = 6;
// つまみをつかめる、つまみの中心からの距離と、描くつまみの半径（画面の px）。
const HANDLE = 8;
const KNOB = 4.5;
// これより動かすまでは、押しただけとみなす（画面の px）。
const NUDGE = 3;
// 動かしている間、つかんだ場所を画像の端からこれだけ内側にとどめる（画面の px）。
// つかんだ場所の近くは必ず見えているので、外に出しきって見失うことがない。
const EDGE = 16;
// 貼り付けたあとの入力欄に入れる文字の数の上限。長すぎると、幅を測るあいだ画面が止まる。絵文字も1文字と数える。
const PASTE_LIMIT = 10_000;

// ウィンドウが隠れていると描画が止まるので、待ち時間には上限をつける。
const painted = () =>
  Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise((resolve) => setTimeout(resolve, 120)),
  ]);
const within = <T,>(promise: Promise<T>, ms: number) =>
  Promise.race([promise.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);

// 図形の大きさ（矢印は長さ、囲いは縦横の長いほう）。これが小さすぎるものは注釈にしない。
const extentOf = (shape: Shape) =>
  shape.kind === "arrow"
    ? Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1)
    : shape.kind === "rect"
      ? Math.max(Math.abs(shape.w), Math.abs(shape.h))
      : 0;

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
  // マウスの下にある、つかめる図形（とつまみ）。
  const [hover, setHover] = createSignal<Grab | null>(null);
  // クリックで選んだ図形の番号。色や太さを替えると、この図形に効く。
  const [selected, setSelected] = createSignal<number | null>(null);
  const [editing, setEditing] = createSignal<Editing | null>(null);
  const [typed, setTyped] = createSignal("");
  // 帯に出している、できなかった理由。copyFailed は、それがコピーの失敗か。
  const [flashed, setFlashed] = createSignal<{ text: string; copyFailed: boolean } | null>(null);

  // ドラッグ中の、まだ確定していない図形。
  let draft: Shape | null = null;
  let draftZoom = 1;
  let drag: Drag | null = null;
  // マウスが最後にあった場所（画像の座標）。canvas から出たら null。
  let mouseAt: { x: number; y: number; zoom: number } | null = null;
  let frame = 0;
  // これまでに出したか、閉じてもらった画像のうち、いちばん新しい番号（Go は、出すたびに番号を進める）。
  let newest = -1;
  let busy = false;
  // 送っている最中のコピー。閉じるか次の画像が来るかして手放したら null に戻す。
  let sending: AbortController | null = null;
  let flashTimer = 0;

  // 入力中の文字の、画面上の大きさ（px）。
  const fontPx = () => SIZES[size()].font;

  function flash(text: string, copyFailed: boolean) {
    setFlashed({ text, copyFailed });
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => setFlashed(null), 4000);
  }

  function clearFlash() {
    clearTimeout(flashTimer);
    setFlashed(null);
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
    // 打ち直しているテキストは、入力欄に出ているので描かない。
    const hidden = editing()?.index ?? -1;
    const list = shapes().map((shape, i) => (held?.to && i === held.index ? held.to : shape));
    list.forEach((shape, i) => i !== hidden && drawShape(ctx, shape));
    if (draft) drawShape(ctx, draft);
    // 選んでいる図形と、マウスの下かつかんでいる図形のつまみ。選んでいるテキストは、点線で囲む。
    const zoom = zoomNow();
    if (!(zoom > 0)) return;
    const picked = selected();
    if (picked !== null && list[picked] && picked !== hidden) drawSelection(ctx, list[picked], KNOB / zoom);
    const active = held?.index ?? hover()?.index ?? -1;
    if (list[active] && active !== hidden && active !== picked) drawHandles(ctx, list[active], KNOB / zoom);
  }

  function redrawSoon() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(redraw);
  }

  // keep が true なら、選んでいる図形をそのまま選んでおく（その図形の色や形だけを変えたとき）。
  function setAll(next: Shape[], before: Shape[][], after: Shape[][], keep = false) {
    draft = null;
    drag = null;
    if (!keep) setSelected(null);
    setShapes(next);
    setPast(before);
    setFuture(after);
    flush();
    rehover();
    redraw();
  }

  // マウスを動かさずに図形が変わったり元の場所へ戻ったりしたら、マウスの下にあるものを読み直す
  // （もうないものを、案内やカーソルで示し続けない）。何も示していなければ、そのまま。
  function rehover() {
    if (hover()) hoverOn(mouseAt && grabAt(mouseAt));
  }

  const reset = () => setAll([], [], []);
  // 図形が何も変わらない変更（動かして元の場所で離した、など）は、取り消しの履歴に積まず、やり直し先も捨てない。
  const change = (next: Shape[], keep = false) =>
    JSON.stringify(next) === JSON.stringify(shapes()) ? setAll(next, past(), future(), keep) : setAll(next, [...past(), shapes()], [], keep);
  const add = (shape: Shape) => change([...shapes(), shape]);
  // index の図形を置き換える（重なりの上下は変えない）。選んでいる図形は、そのまま選んでおく。
  const replace = (index: number, shape: Shape) => change(shapes().map((s, i) => (i === index ? shape : s)), true);

  function select(index: number | null) {
    setSelected(index);
    flush();
    redraw();
  }

  // index の図形を消す。
  const remove = (index: number) => change(shapes().filter((_, i) => i !== index));

  function undo() {
    commitText();
    const list = past();
    if (list.length) setAll(list[list.length - 1], list.slice(0, -1), [...future(), shapes()]);
  }

  function redo() {
    commitText();
    const list = future();
    if (list.length) setAll(list[list.length - 1], [...past(), shapes()], list.slice(0, -1));
  }

  // 表示の倍率（画面の px ÷ 画像のピクセル）。
  const zoomNow = () => canvas.getBoundingClientRect().width / canvas.width;

  function toImage(event: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    const zoom = rect.width / canvas.width;
    return { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom, zoom };
  }

  // その場所でつかめる図形（重なっていれば、手前のもの）。図形ごとに、つまみを先に見る。なければ null。
  function grabAt(point: { x: number; y: number; zoom: number }): Grab | null {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const list = shapes();
    for (let i = list.length - 1; i >= 0; i--) {
      const handle = handleAt(list[i], point.x, point.y, HANDLE / point.zoom);
      if (handle || hits(ctx, list[i], point.x, point.y, GRAB / point.zoom)) return { index: i, handle };
    }
    return null;
  }

  const sameGrab = (a: Grab | null, b: Grab | null) => JSON.stringify(a) === JSON.stringify(b);

  function hoverOn(next: Grab | null) {
    const now = hover();
    if (sameGrab(now, next)) return;
    setHover(next);
    // つまみは、マウスの下の図形にだけ出す。
    if (now?.index !== next?.index) redrawSoon();
  }

  function beginEditing(at: Editing, text: string) {
    setEditing(at);
    setTyped(text);
    flush();
    input.value = text;
    input.focus();
    input.select();
  }

  function startText(point: { x: number; y: number; zoom: number }) {
    // 押した場所が、1行目の縦の中央になるように置く。
    const y = point.y - (fontPx() * LINE_HEIGHT) / 2 / point.zoom;
    beginEditing({ x: point.x, y, zoom: point.zoom, color: color(), size: fontPx() / point.zoom, index: null }, "");
  }

  // 置いたテキストを、入力欄に戻して打ち直す。ほかの図形なら、何もしない。
  function editText(index: number, zoom: number) {
    const label = shapes()[index];
    if (label.kind !== "text") return;
    hoverOn(null);
    setSelected(null);
    beginEditing({ x: label.x, y: label.y, zoom, color: label.color, size: label.size, index }, label.text);
    redraw();
  }

  function commitText() {
    const at = editing();
    if (!at) return;
    const text = input.value.replace(/\s+$/, "");
    setEditing(null);
    flush();
    const label: Shape | null = text.trim() ? { kind: "text", x: at.x, y: at.y, text, color: at.color, size: at.size } : null;
    if (at.index === null) {
      if (label) add(label);
      return;
    }
    // 文字を全部消して確定したら、そのテキストを消す。
    if (!label) remove(at.index);
    else replace(at.index, label);
  }

  function cancelText() {
    const at = editing();
    setEditing(null);
    flush();
    if (at?.index != null) redraw();
  }

  // 打っている途中で色や大きさを替えたら、打っている文字もその色・大きさにする。
  // 図形を選んでいるときは、その図形の色・太さ（テキストなら大きさ）も替える。
  function pickColor(value: string) {
    setColor(value);
    setEditing((at) => at && { ...at, color: value });
    restyle((shape) => ({ ...shape, color: value }));
  }

  function pickSize(index: number) {
    setSize(index);
    resizeEditing(SIZES[index].font);
    const zoom = zoomNow();
    restyle((shape) =>
      shape.kind === "text" ? { ...shape, size: SIZES[index].font / zoom } : { ...shape, width: SIZES[index].stroke / zoom },
    );
  }

  // 打っている文字を、画面で px の大きさにする。
  function resizeEditing(px: number) {
    setEditing((at) => {
      if (!at) return at;
      const size = px / at.zoom;
      // 新しく打っているときは、押した場所が1行目の縦の中央のままになるように、上端をずらす。
      // 置いたテキストを打ち直しているときは、上端を動かさない。
      const y = at.index === null ? at.y + ((at.size - size) * LINE_HEIGHT) / 2 : at.y;
      return { ...at, size, y };
    });
  }

  // 打っているテキストか、選んでいるテキストの文字を、1段大きく・小さくする。どちらもなければ何もしない。
  function resizeText(step: 1 | -1) {
    const at = editing();
    if (at) {
      resizeEditing(steppedFont(at.size * at.zoom, step));
      // 続けて押したときに、変えたあとの大きさから数える。
      flush();
      return;
    }
    const index = selected();
    const shape = index === null ? null : shapes()[index];
    if (shape?.kind !== "text") return;
    const zoom = zoomNow();
    const next = { ...shape, size: steppedFont(shape.size * zoom, step) / zoom };
    // 端まで来て変わらなければ、取り消しの履歴を増やさない。
    if (Math.abs(next.size - shape.size) > 1e-6) replace(index!, next);
  }

  function restyle(apply: (shape: Shape) => Shape) {
    const index = selected();
    const shape = index === null ? null : shapes()[index];
    if (!shape) return;
    replace(index!, apply(shape));
  }

  // 入力欄の大きさ（画面の px）。打った文字に合わせて広げる。
  const inputBox = createMemo(() => {
    const at = editing();
    const ctx = at && canvas.getContext("2d");
    if (!at || !ctx) return { width: 0, height: 0 };
    const px = at.size * at.zoom;
    const lines = typed().split("\n").length;
    // 幅は、画面に出ている大きさの文字で測る（システムのフォントは、大きさによって字間が変わる）。
    return { width: textWidth(ctx, typed(), px) + px, height: lines * px * LINE_HEIGHT };
  });

  // 長すぎる貼り付けを、入る前に断る。途中で切って入れると、切れたことに気づかずにコピーしてしまう。
  function beforeinput(event: InputEvent) {
    if (event.inputType !== "insertFromPaste") return;
    const { value, selectionStart, selectionEnd } = input;
    const next = [value.slice(0, selectionStart), event.data, value.slice(selectionEnd)].join("");
    if ([...next].length <= PASTE_LIMIT) return;
    event.preventDefault();
    flash("貼り付けると1万文字を超えるので、入れませんでした。", false);
  }

  function pointerdown(event: PointerEvent) {
    if (event.button !== 0 || !shot() || busy) return;
    const point = (mouseAt = toImage(event));
    commitText();
    // 図形のない所を押したら、選ぶのをやめる（そこから新しく描く）。
    const grabbed = grabAt(point);
    if (!grabbed && selected() !== null) select(null);
    // 図形の上で押したら、新しく描かずに、その図形を動かす（つまみなら、形を変える）。
    const grab = grabbed;
    if (grab) {
      drag = { ...grab, from: shapes()[grab.index], x: point.x, y: point.y, zoom: point.zoom, to: null };
      hoverOn(grab);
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

  // つかんでいる図形・引いている図形を、ポインタの場所まで進める。変わったら true。
  function follow(point: { x: number; y: number; zoom: number }) {
    if (drag?.handle) {
      const handle = drag.handle;
      // つまみは、画像の外へは出さない。
      const at = handlesOf(drag.from).find((h) => JSON.stringify(h.handle) === JSON.stringify(handle))!;
      const dx = Math.min(Math.max(at.x + point.x - drag.x, 0), canvas.width) - at.x;
      const dy = Math.min(Math.max(at.y + point.y - drag.y, 0), canvas.height) - at.y;
      if (!drag.to && Math.hypot(point.x - drag.x, point.y - drag.y) * point.zoom < NUDGE) return false;
      drag.to = reshaped(drag.from, handle, dx, dy);
      return true;
    }
    if (drag) {
      // はじめから端にある図形は、つかんだ場所より外へ行かないようにするだけで、内側へは飛ばさない。
      const inset = EDGE / point.zoom;
      const keep = (value: number, start: number, size: number) =>
        Math.min(Math.max(value, Math.min(inset, start)), Math.max(size - inset, start));
      const dx = keep(point.x, drag.x, canvas.width) - drag.x;
      const dy = keep(point.y, drag.y, canvas.height) - drag.y;
      if (!drag.to && Math.hypot(dx, dy) * point.zoom < NUDGE) return false;
      drag.to = moved(drag.from, dx, dy);
      return true;
    }
    if (!draft) return false;
    if (draft.kind === "arrow") draft = { ...draft, x2: point.x, y2: point.y };
    else if (draft.kind === "rect") draft = { ...draft, w: point.x - draft.x, h: point.y - draft.y };
    return true;
  }

  function pointermove(event: PointerEvent) {
    const point = (mouseAt = toImage(event));
    if (!drag && !draft) {
      hoverOn(event.buttons === 0 && !busy ? grabAt(point) : null);
      return;
    }
    if (follow(point)) redrawSoon();
  }

  function pointerup(event: PointerEvent) {
    // 離した場所は、最後に動いたと知らされた場所と違うことがある。離した場所までを図形にする。
    follow((mouseAt = toImage(event)));
    if (drag) {
      const { index, to, zoom, handle } = drag;
      drag = null;
      cancelAnimationFrame(frame);
      // 押した図形を選ぶ（動かしたり形を変えたりしたあとも、選んだままにする）。
      setSelected(index);
      // 形を変えて、押してすぐ離したほどの大きさになったものは、元のままにする。
      if (to && (!handle || extentOf(to) * zoom >= 4)) replace(index, to);
      else {
        flush();
        redraw();
      }
      return;
    }
    const shape = draft;
    if (!shape) return;
    draft = null;
    cancelAnimationFrame(frame);
    // 押してすぐ離しただけのものは、図形にしない。
    if (extentOf(shape) * draftZoom >= 4) add(shape);
    else redraw();
  }

  // ダブルクリックした所に置いたテキストがあれば、打ち直す（どの道具でも）。
  function dblclick(event: MouseEvent) {
    if (!shot() || busy || editing()) return;
    const point = toImage(event);
    const grab = grabAt(point);
    if (grab) editText(grab.index, point.zoom);
  }

  // 描いている途中・動かしている途中のものをやめて、元に戻す。
  function cancelDraft() {
    draft = null;
    drag = null;
    cancelAnimationFrame(frame);
    rehover();
    redraw();
  }

  // 閉じる。WebView は隠れている間は描き直さないので、空にしてから隠してもらう
  // （そうしないと、次に開いた瞬間に前の画像が一瞬見える）。
  async function close() {
    const current = shot();
    if (!current) return closeUnseen();
    // 閉じたあとでクリップボードが変わらないように、送っている最中のコピーはやめる。
    sending?.abort();
    release();
    setEditing(null);
    setShot(null);
    setHover(null);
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
    const current = await api.editorShot().catch(console.error);
    // 聞いている間に届いた画像は、閉じない。もう閉じたものも、もう一度は閉じない。
    if (!current || current.token <= newest) return;
    newest = current.token;
    api.editorClose(current.token).catch(console.error);
  }

  async function open(next: EditorShot) {
    // 起動時に聞いた返事は遅れることがあり、同じ画像が "shot" でも届く。もう出したか閉じた画像に、戻さない。
    if (next.token <= newest) return;
    newest = next.token;
    // 前の画像のコピーは、送り終えるまで続けさせる。その結果（失敗の理由も）は、この画像には出さない。
    release();
    clearFlash();
    setEditing(null);
    setShot(next);
    setHover(null);
    reset();
    image.src = next.url;
    await within(image.decode(), 1500);
    await painted();
    // 待つ間に閉じたか、次の画像に替わっていたら、知らせない。
    if (shot() === next) api.editorReady(next.token).catch(console.error);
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
    if (failure) flash(errorText(failure.reason), true);
    else await close();
  }

  // esc でやめるものがないときは、コピーして閉じる。コピーできなかった理由が出ていたら、コピーせずに閉じる
  // （このウィンドウには閉じるボタンがないので、コピーが失敗し続けても出られるようにする）。
  const finish = () => (flashed()?.copyFailed && !busy ? close() : copy());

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
    // ⌘+ / ⌘−（JIS の ⌘; も ⌘+ とみなす）で、文字を大きく・小さくする。
    const grow = command && (["+", "=", ";"].includes(event.key) || event.code === "Equal");
    const shrink = command && (event.key === "-" || event.code === "Minus");
    if ((grow || shrink) && !event.isComposing) {
      // ほかに効くものがなくても、WebView の拡大・縮小にはさせない。
      resizeText(grow ? 1 : -1);
      event.preventDefault();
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
    } else if (plain && event.key === "Escape") draft || drag ? cancelDraft() : selected() !== null ? select(null) : finish();
    else if (plain && (event.key === "Backspace" || event.key === "Delete")) selected() !== null ? remove(selected()!) : undo();
    else if (plain && !event.shiftKey && picked) setTool(picked.id);
    else if (plain && !event.shiftKey && COLORS[digit]) pickColor(COLORS[digit].value);
    else return;
    event.preventDefault();
  }

  const hints = createMemo((): { list: HintSpec[]; escape: string } => {
    if (editing()) {
      return { list: [{ kbd: "↵", label: "確定" }, { kbd: "⇧↵", label: "改行" }, SIZE_HINT], escape: "入力をやめる" };
    }
    const list: HintSpec[] = [{ kbd: "↵", label: "コピーして閉じる" }];
    const index = selected();
    const picked = index !== null;
    // 案内は、いちばん小さい注釈のウィンドウ（幅 672px）の1行に収める。
    // 選んでいるときは、取り消しの代わりに、選んだ図形にできることを出す。テキストなら、色の代わりに大きさを出す。
    if (picked) list.push(shapes()[index]?.kind === "text" ? SIZE_HINT : { kbd: "1〜6", label: "色を変える" }, { kbd: "⌫", label: "消す" });
    else if (past().length) list.push({ kbd: "⌘Z", label: "取り消す" });
    const grab = hover();
    const shape = grab && shapes()[grab.index];
    if (grab?.handle) list.push({ kbd: "ドラッグ", label: grab.handle.kind === "end" ? "端を動かす" : "大きさを変える" });
    // 動かせることはカーソルでも分かるので、選んでいるときは出さない。
    else if (shape && !picked) list.push({ kbd: "ドラッグ", label: "動かす" });
    if (shape?.kind === "text") list.push({ kbd: "ダブルクリック", label: "打ち直す" });
    return { list, escape: picked ? "選ぶのをやめる" : "閉じる" };
  });

  // 画像の上のカーソル。つまみの上では形を変える向き、図形の上では動かす形にする。
  const pointer = createMemo(() => {
    const grab = hover();
    const shape = grab && shapes()[grab.index];
    if (grab?.handle && shape) return grab.handle.kind === "end" ? "grab" : backslash(shape, grab.handle) ? "nwse" : "nesw";
    if (shape) return "move";
    return tool() === "text" ? "text" : "draw";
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
    pointer,
    leave: () => {
      mouseAt = null;
      hoverOn(null);
    },
    editing,
    typed,
    flashText: () => flashed()?.text,
    hints,
    inputBox,
    setTool,
    setColor: pickColor,
    setSize: pickSize,
    undo,
    redo,
    copy,
    close,
    pointerdown,
    pointermove,
    pointerup,
    dblclick,
    cancelDraft,
    commitText,
    beforeinput,
    input: () => setTyped(input.value),
    bindCanvas: (el: HTMLCanvasElement) => (canvas = el),
    bindImage: (el: HTMLImageElement) => (image = el),
    bindInput: (el: HTMLTextAreaElement) => (input = el),
  };
}
