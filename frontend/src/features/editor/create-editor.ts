import { createEffect, createMemo, createSignal, flush, onSettled } from "solid-js";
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

// 画面の px で now の文字を、1段大きく（step が 1）・小さく（-1）した大きさ。端まで来たら、端の段のまま。
// 倍率で割って掛け直した now には端数が付くので、丸めてから段と比べる。
export function steppedFont(now: number, step: 1 | -1) {
  const px = Math.round(now);
  return step === 1 ? (FONT_STEPS.find((size) => size > px) ?? FONT_STEPS.at(-1)!) : ([...FONT_STEPS].reverse().find((size) => size < px) ?? FONT_STEPS[0]);
}

// 入力中のテキスト。x・y は画像のピクセルでの左上、zoom は表示の倍率（画面の px ÷ 画像のピクセル）。
// size は画像のピクセルでの文字の大きさ。index は打ち直している置いたテキストの番号（新しく打っているなら、置いたときに付く番号）。
type Editing = { x: number; y: number; zoom: number; color: string; size: number; index: number };

// 画像の座標での場所と、そのときの表示の倍率（画面の px ÷ 画像のピクセル）。
type Point = { x: number; y: number; zoom: number };

// つかめる場所。handle がなければ図形ごと、あればそのつまみ。
type Grab = { index: number; handle: Handle | null };

// 押しているあいだのドラッグ。index は動かしている図形の番号で、新しく引いているなら、置いたときに付く番号。
// picked は、離したあとに選ぶ図形。least より小さくなった図形は置かない（画面の px）。
// shapeAt は、ポインタがそこにあるときの図形（まだ動かしたことにならなければ undefined）。to は、最後に知らされた場所での図形。
type Drag = { index: number; picked: number | null; least: number; shapeAt: (point: Point) => Shape | undefined; to?: Shape };

// 図形をつかめる、線からの距離（画面の px）。
const GRAB = 6;
// つまみをつかめる、つまみの中心からの距離と、描くつまみの半径（画面の px）。
const HANDLE = 8;
const KNOB = 4.5;
// これより動かすまでは、押しただけとみなす（画面の px）。
const NUDGE = 3;
// 描くか形を変えるかして、これより小さくなったものは、押してすぐ離しただけとみなす（画面の px）。
const LEAST = 4;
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
  let ctx!: CanvasRenderingContext2D;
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
  // マウスの下にある、つかめる図形の番号と、つまみ。引いているあいだは、つかんでいるもの。
  const [over, setOver] = createSignal<number>();
  const [handle, setHandle] = createSignal<Handle | null>();
  // クリックで選んだ図形の番号。色や太さを替えると、この図形に効く。
  const [selected, setSelected] = createSignal<number | null>(null);
  const [editing, setEditing] = createSignal<Editing | null>(null);
  const [typed, setTyped] = createSignal("");
  // 帯に出している、できなかった理由。copyFailed は、それがコピーの失敗か。
  const [flashed, setFlashed] = createSignal<{ text: string; copyFailed: boolean } | null>(null);

  let drag: Drag | null = null;
  // マウスが最後にあった場所。canvas から出たら null。
  let mouseAt: Point | null = null;
  let frame = 0;
  // これまでに出したか、閉じてもらった画像のうち、いちばん新しい番号（Go は、出すたびに番号を進める）。
  let newest = -1;
  // 送っている最中のコピー。閉じるか次の画像が来るかして手放したら null に戻す。あとで結果が返ってきても、もう何もしない。
  let sending: AbortController | null = null;
  let flashTimer = 0;

  // 入力中の文字の、画面上の大きさ（px）。
  const fontPx = () => SIZES[size()].font;

  function flash(text: string, copyFailed: boolean) {
    setFlashed({ text, copyFailed });
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => setFlashed(null), 4000);
  }

  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const list = [...shapes()];
    if (drag?.to) list[drag.index] = drag.to;
    // 打ち直しているテキストは、入力欄に出ているので描かない。
    const at = editing();
    list.forEach((shape, i) => i !== at?.index && drawShape(ctx, shape));
    if (at) return;
    // 選んでいる図形と、マウスの下かつかんでいる図形のつまみ。選んでいるテキストは、点線で囲む。
    const knob = KNOB / zoomNow();
    const picked = selected();
    list.forEach((shape, i) => {
      if (i === picked) drawSelection(ctx, shape, knob);
      else if (i === over()) drawHandles(ctx, shape, knob);
    });
  }

  // 次のフレームで描く。それまでに何度呼んでも、描くのは1回だけ。
  function redrawSoon() {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      redraw();
    });
  }

  function hoverOn(grab?: Grab) {
    setOver(grab?.index);
    setHandle(grab?.handle);
  }

  // 変えたことを画面に出す。マウスを動かさずに図形が変わることもあるので、マウスの下にあるものも読み直す。
  function settle() {
    flush();
    hoverOn(mouseAt ? grabAt(mouseAt) : undefined);
    flush();
    redraw();
  }

  // 図形と、取り消しで戻る先・やり直しで進む先を、まとめて置き換える。picked は、そのあと選んでおく図形。
  function setAll(next: Shape[], before: Shape[][], after: Shape[][], picked: number | null) {
    drag = null;
    setSelected(picked);
    setShapes(next);
    setPast(before);
    setFuture(after);
    settle();
  }

  const reset = () => setAll([], [], [], null);

  // 図形を変える。何も変わらない変更（動かして元の場所で離した、など）は、取り消しの履歴に積まず、やり直し先も捨てない。
  // コピーを送っている最中は変えない（送った画像に入らず、閉じると失われる）。
  function change(next: Shape[], picked: number | null) {
    if (sending) return;
    if (JSON.stringify(next) === JSON.stringify(shapes())) setAll(next, past(), future(), picked);
    else setAll(next, [...past(), shapes()], [], picked);
  }

  // index の図形を置き換える（重なりの上下は変えない）。index が図形の数と同じなら、いちばん手前に足す。
  function put(index: number, shape: Shape, picked: number | null) {
    const next = [...shapes()];
    next[index] = shape;
    change(next, picked);
  }

  const remove = (index: number) => change(shapes().filter((_, i) => i !== index), null);

  function select(index: number | null) {
    setSelected(index);
    settle();
  }

  function undo() {
    commitText();
    const list = past();
    if (list.length && !sending) setAll(list.at(-1)!, list.slice(0, -1), [...future(), shapes()], null);
  }

  function redo() {
    commitText();
    const list = future();
    if (list.length && !sending) setAll(list.at(-1)!, [...past(), shapes()], list.slice(0, -1), null);
  }

  // 表示の倍率（画面の px ÷ 画像のピクセル）。
  const zoomNow = () => canvas.getBoundingClientRect().width / canvas.width;

  function toImage(event: MouseEvent): Point {
    const rect = canvas.getBoundingClientRect();
    const zoom = zoomNow();
    return { x: (event.clientX - rect.left) / zoom, y: (event.clientY - rect.top) / zoom, zoom };
  }

  // その場所でつかめる図形（重なっていれば、手前のもの）。図形ごとに、つまみを先に見る。コピーを送っている最中は、何もつかめない。
  function grabAt(point: Point): Grab | undefined {
    if (sending) return;
    const list = shapes();
    for (let i = list.length - 1; i >= 0; i--) {
      const handle = handleAt(list[i], point.x, point.y, HANDLE / point.zoom);
      if (handle || hits(ctx, list[i], point.x, point.y, GRAB / point.zoom)) return { index: i, handle };
    }
  }

  function beginEditing(at: Editing, text: string) {
    setSelected(null);
    setEditing(at);
    setTyped(text);
    // 入力欄が出てからでないと、フォーカスを移せない。
    flush();
    input.value = text;
    input.focus();
    input.select();
    redraw();
  }

  function startText(point: Point) {
    // 押した場所が、1行目の縦の中央になるように置く。
    const y = point.y - (fontPx() * LINE_HEIGHT) / 2 / point.zoom;
    beginEditing({ x: point.x, y, zoom: point.zoom, color: color(), size: fontPx() / point.zoom, index: shapes().length }, "");
  }

  function commitText() {
    const at = editing();
    if (!at) return;
    const text = input.value.replace(/\s+$/, "");
    setEditing(null);
    // 文字を全部消して確定したら、そのテキストを消す。新しく打っていたなら、何も入れない。
    if (text.trim()) put(at.index, { kind: "text", x: at.x, y: at.y, text, color: at.color, size: at.size }, null);
    else remove(at.index);
  }

  function cancelText() {
    setEditing(null);
    settle();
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
    resizeEditing(() => SIZES[index].font);
    const zoom = zoomNow();
    restyle((shape) =>
      shape.kind === "text" ? { ...shape, size: SIZES[index].font / zoom } : { ...shape, width: SIZES[index].stroke / zoom },
    );
  }

  // 打っている文字を、resize が返す大きさにする（どちらも画面の px）。
  function resizeEditing(resize: (px: number) => number) {
    const resized = (at: Editing): Editing => {
      const size = resize(at.size * at.zoom) / at.zoom;
      // 新しく打っているときは、押した場所が1行目の縦の中央のままになるように、上端をずらす。
      // 置いたテキストを打ち直しているときは、上端を動かさない。
      const y = shapes()[at.index] ? at.y : at.y + ((at.size - size) * LINE_HEIGHT) / 2;
      return { ...at, size, y };
    };
    setEditing((at) => at && resized(at));
  }

  // 打っているテキストか、選んでいるテキストの文字を、1段大きく・小さくする。どちらもなければ何もしない。
  function resizeText(step: 1 | -1) {
    const next = (px: number) => steppedFont(px, step);
    resizeEditing(next);
    const zoom = zoomNow();
    restyle((shape) => (shape.kind === "text" ? { ...shape, size: next(shape.size * zoom) / zoom } : shape));
  }

  // 選んでいる図形を変える。選んだままにする。
  function restyle(apply: (shape: Shape) => Shape) {
    const index = selected();
    if (index !== null) put(index, apply(shapes()[index]), index);
  }

  // 入力欄の大きさ（画面の px）。打った文字に合わせて広げる。
  function inputBox(at: Editing) {
    const px = at.size * at.zoom;
    const lines = typed().split("\n").length;
    // 幅は、画面に出ている大きさの文字で測る（システムのフォントは、大きさによって字間が変わる）。
    return { width: textWidth(ctx, typed(), px) + px, height: lines * px * LINE_HEIGHT };
  }

  // 長すぎる貼り付けを、入る前に断る。途中で切って入れると、切れたことに気づかずにコピーしてしまう。
  function beforeinput(event: InputEvent) {
    if (event.inputType !== "insertFromPaste") return;
    const { value, selectionStart, selectionEnd } = input;
    const next = [value.slice(0, selectionStart), event.data, value.slice(selectionEnd)].join("");
    if ([...next].length <= PASTE_LIMIT) return;
    event.preventDefault();
    flash("貼り付けると1万文字を超えるので、入れませんでした。", false);
  }

  // 図形のない所から引く、新しい図形。
  function drawFrom(start: Point) {
    const style = { color: color(), width: SIZES[size()].stroke / start.zoom };
    const arrow = tool() === "arrow";
    return ({ x, y }: Point): Shape =>
      arrow
        ? { kind: "arrow", x1: start.x, y1: start.y, x2: x, y2: y, ...style }
        : { kind: "rect", x: start.x, y: start.y, w: x - start.x, h: y - start.y, ...style };
  }

  // つかんだ図形を、引いたぶんだけ動かしたもの。はじめから端にある図形は、つかんだ場所より外へ行かないようにするだけで、内側へは飛ばさない。
  function moveFrom(start: Point, from: Shape) {
    const inset = EDGE / start.zoom;
    const keep = (value: number, at: number, size: number) => Math.min(Math.max(value, Math.min(inset, at)), Math.max(size - inset, at)) - at;
    return pastNudge(start, ({ x, y }) => [keep(x, start.x, canvas.width), keep(y, start.y, canvas.height)], (dx, dy) => moved(from, dx, dy));
  }

  // つかんだつまみを、引いたぶんだけ動かした形。つまみは、画像の外へは出さない。
  function reshapeFrom(start: Point, from: Shape, handle: Handle) {
    const at = handlesOf(from).find((h) => h.handle === handle)!;
    const keep = (value: number, size: number) => Math.min(Math.max(value, 0), size);
    return pastNudge(start, ({ x, y }) => [x - start.x, y - start.y], (dx, dy) =>
      reshaped(from, handle, keep(at.x + dx, canvas.width) - at.x, keep(at.y + dy, canvas.height) - at.y),
    );
  }

  // 一度 NUDGE より動かすまでは、動かしたことにしない。動きはじめたら、元の場所の近くへ戻しても付いていく。
  function pastNudge(start: Point, by: (point: Point) => [number, number], shape: (dx: number, dy: number) => Shape) {
    let started = false;
    return (point: Point) => {
      const [dx, dy] = by(point);
      started ||= Math.hypot(dx, dy) * start.zoom >= NUDGE;
      return started ? shape(dx, dy) : undefined;
    };
  }

  function pointerdown(event: PointerEvent) {
    if (event.button !== 0 || !shot() || sending) return;
    const point = (mouseAt = toImage(event));
    commitText();
    // 図形の上で押したら、新しく描かずに、その図形を動かす（つまみなら、形を変える）。
    const grab = grabAt(point);
    if (grab) {
      const { index, handle } = grab;
      const from = shapes()[index];
      hoverOn(grab);
      drag = handle
        ? { index, picked: index, least: LEAST, shapeAt: reshapeFrom(point, from, handle) }
        : { index, picked: index, least: 0, shapeAt: moveFrom(point, from) };
    } else {
      // 図形のない所を押したら、選ぶのをやめて、そこから新しく描く。描いたばかりの図形は選ばない。
      select(null);
      if (tool() === "text") {
        startText(point);
        return;
      }
      drag = { index: shapes().length, picked: null, least: LEAST, shapeAt: drawFrom(point) };
    }
    canvas.setPointerCapture(event.pointerId);
  }

  function pointermove(event: PointerEvent) {
    mouseAt = toImage(event);
    if (drag) {
      drag.to = drag.shapeAt(mouseAt);
      redrawSoon();
    } else hoverOn(event.buttons === 0 ? grabAt(mouseAt) : undefined);
  }

  function pointerup(event: PointerEvent) {
    const point = (mouseAt = toImage(event));
    const held = drag;
    drag = null;
    // 離した場所は、最後に動いたと知らされた場所と違うことがある。離した場所までを図形にする。
    const to = held?.shapeAt(point);
    if (!held) settle();
    else if (to && extentOf(to) * point.zoom >= held.least) put(held.index, to, held.picked);
    else select(held.picked);
  }

  // ダブルクリックした所に置いたテキストがあれば、打ち直す（どの道具でも）。ほかの図形なら、何もしない。
  function dblclick(event: MouseEvent) {
    const point = toImage(event);
    const grab = grabAt(point);
    if (!grab) return;
    const { index } = grab;
    const shape = shapes()[index];
    if (shape.kind !== "text") return;
    const { x, y, text, color, size } = shape;
    beginEditing({ x, y, zoom: point.zoom, color, size, index }, text);
  }

  // 描いている途中・動かしている途中のものをやめて、元に戻す。
  function cancelDrag() {
    drag = null;
    settle();
  }

  // 閉じる。WebView は隠れている間は描き直さないので、空にしてから隠してもらう
  // （そうしないと、次に開いた瞬間に前の画像が一瞬見える）。
  async function close() {
    const current = shot();
    if (!current) return void closeUnseen();
    // 閉じたあとでクリップボードが変わらないように、送っている最中のコピーはやめる。
    sending?.abort();
    sending = null;
    setEditing(null);
    setShot(null);
    setFlashed(null);
    reset();
    image.removeAttribute("src");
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
    sending = null;
    setFlashed(null);
    setEditing(null);
    setShot(next);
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
    // 引いている途中のものは、まだ注釈になっていない。見えているものと違う画像を送らないように、離すまで待ってもらう。
    if (!current || sending || drag) return;
    commitText();
    const mine = (sending = new AbortController());
    settle();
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
    sending = null;
    if (failure) {
      settle();
      flash(errorText(failure.reason), true);
    } else close();
  }

  // esc は、いちばん内側のものだけをやめる。何もなければ、コピーして閉じる。コピーできなかった理由が出ていたら、コピーせずに閉じる
  // （このウィンドウには閉じるボタンがないので、コピーが失敗し続けても出られるようにする）。コピーを送っている最中は、何もしない。
  function escape() {
    if (drag) cancelDrag();
    else if (sending) return;
    else if (selected() !== null) select(null);
    else if (flashed()?.copyFailed) close();
    else copy();
  }

  // 選んだ図形を消す。選んでいなければ、取り消す。
  function erase() {
    const index = selected();
    if (index === null) undo();
    else remove(index);
  }

  // キーが何の操作か。注釈の画面のものでないキー（⌘Q など）と、打っている途中に入力欄へ任せるキーは undefined。
  function actionOf(event: KeyboardEvent): (() => unknown) | undefined {
    // 日本語入力の変換中は、IME に任せる。
    if (event.isComposing) return;
    const command = event.metaKey && !event.ctrlKey && !event.altKey;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    // 画像を受け取れていなくても、esc では閉じられるようにする。
    if (!shot()) return plain && event.key === "Escape" ? close : undefined;
    // ⌘+ / ⌘−（JIS の ⌘; も ⌘+ とみなす）。ほかに効くものがなくても、WebView の拡大・縮小にはさせない。
    if (command && (["+", "=", ";"].includes(event.key) || event.code === "Equal")) return () => resizeText(1);
    if (command && (event.key === "-" || event.code === "Minus")) return () => resizeText(-1);
    if (editing()) {
      // WebKit は、変換を確定する Enter で isComposing が false になる。
      if (event.keyCode === 229) return;
      if (event.key === "Escape") return cancelText;
      return event.key === "Enter" && !event.shiftKey ? commitText : undefined;
    }
    if (command && event.code === "KeyC") return copy;
    if (command && event.code === "KeyZ") return event.shiftKey ? redo : undo;
    if (!plain) return;
    if (event.key === "Escape") return escape;
    if (event.key === "Backspace" || event.key === "Delete") return erase;
    if (event.shiftKey) return;
    // 押しっぱなしの繰り返しでは、コピーしない。
    if (event.key === "Enter") return event.repeat ? () => {} : copy;
    const picked = TOOLS.find((t) => "Key" + t.key === event.code);
    if (picked) return () => setTool(picked.id);
    const color = COLORS.find((_, i) => "Digit" + (i + 1) === event.code);
    return color && (() => pickColor(color.value));
  }

  function keydown(event: KeyboardEvent) {
    const run = actionOf(event);
    if (!run) return;
    event.preventDefault();
    // 引いているあいだは、esc でやめるほかは何もしない（つかんでいない図形が消えたり、帯が替わったりしない）。
    if (!drag || run === escape) run();
  }

  // マウスの下の図形。
  const hovered = () => shapes().find((_, i) => i === over());

  const hints = createMemo((): { list: HintSpec[]; escape: string } => {
    if (editing()) {
      return { list: [{ kbd: "↵", label: "確定" }, { kbd: "⇧↵", label: "改行" }, SIZE_HINT], escape: "入力をやめる" };
    }
    const list: HintSpec[] = [{ kbd: "↵", label: "コピーして閉じる" }];
    const index = selected();
    const picked = index !== null;
    // 案内は、いちばん小さい注釈のウィンドウ（幅 672px）の1行に収める。
    // 選んでいるときは、取り消しの代わりに、選んだ図形にできることを出す。テキストなら、色の代わりに大きさを出す。
    if (picked) list.push(shapes()[index].kind === "text" ? SIZE_HINT : { kbd: "1〜6", label: "色を変える" }, { kbd: "⌫", label: "消す" });
    else if (past().length) list.push({ kbd: "⌘Z", label: "取り消す" });
    const shape = hovered();
    const grip = handle();
    if (grip) list.push({ kbd: "ドラッグ", label: grip.kind === "end" ? "端を動かす" : "大きさを変える" });
    // 動かせることはカーソルでも分かるので、選んでいるときは出さない。
    else if (shape && !picked) list.push({ kbd: "ドラッグ", label: "動かす" });
    if (shape?.kind === "text") list.push({ kbd: "ダブルクリック", label: "打ち直す" });
    return { list, escape: picked ? "選ぶのをやめる" : "閉じる" };
  });

  // 画像の上のカーソル。つまみの上では形を変える向き、図形の上では動かす形にする。
  const pointer = createMemo(() => {
    const shape = hovered();
    const grip = handle();
    if (!shape) return tool() === "text" ? "text" : "draw";
    if (!grip) return "move";
    return grip.kind === "end" ? "grab" : backslash(shape, grip) ? "nwse" : "nesw";
  });

  // つまみは、マウスの下の図形にだけ出す。
  createEffect(over, redrawSoon);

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
    canUndo: () => past().length > 0,
    canRedo: () => future().length > 0,
    pointer,
    leave: () => {
      mouseAt = null;
      hoverOn();
    },
    editing,
    flashText: () => flashed()?.text,
    hints,
    inputBox,
    setTool,
    setColor: pickColor,
    setSize: pickSize,
    undo,
    redo,
    copy,
    pointerdown,
    pointermove,
    pointerup,
    dblclick,
    cancelDrag,
    beforeinput,
    input: () => setTyped(input.value),
    bindCanvas: (el: HTMLCanvasElement) => {
      canvas = el;
      ctx = el.getContext("2d")!;
    },
    bindImage: (el: HTMLImageElement) => (image = el),
    bindInput: (el: HTMLTextAreaElement) => (input = el),
  };
}
