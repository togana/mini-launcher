import { render } from "@solidjs/web";
import { vi } from "vitest";
import { css } from "../../styled-system/css";
import type { EditorShot } from "../api/wails";
import { App } from "../app/app";
import { Editor } from "../features/editor/editor";
import { SHOT, type Backend } from "./backend";
import { fakeCanvas } from "./canvas";

type KeyInit = KeyboardEventInit & { keyCode?: number };

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const text = (selector: string) => $(selector)?.textContent ?? "";

// どちらの画面でも使う、動かす道具と待つ道具。
const hands = {
  key(key: string, init: KeyInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    if (init.keyCode !== undefined) Object.defineProperty(event, "keyCode", { value: init.keyCode });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return event;
  },
  click(el: Element) {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  },
  // 検索の返事や描き直しが落ち着くまで待つ。
  settle: (check: () => void) => vi.waitFor(check, { timeout: 1000, interval: 5 }),
  // 起きないことを確かめる前に、進行中の処理を流しきる。
  idle: () => (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(20) : new Promise((resolve) => setTimeout(resolve, 20))),
};

// 画面をユーザーと同じ入口（キー、入力、クリック、Go からのイベント）で動かし、
// 検証スキルと同じ id・role で読む。開いたとみなす条件は、ふつうは "show" のあとの呼び出しで決める。
// 起動に失敗する場合など、その呼び出しが来ないテストは opened で条件を渡す。
export async function openScreen(backend: Backend, view = "launcher", opened?: () => boolean) {
  document.body.innerHTML = '<div id="root"></div>';
  const dispose = render(() => <App />, document.getElementById("root")!);

  let token = 0;
  const screen = {
    ...hands,
    dispose,
    $,
    text,
    input: () => $<HTMLInputElement>("#query")!,
    rows: () => [...document.querySelectorAll<HTMLElement>("#list [role=option]")],
    titles: () => screen.rows().map((row) => row.children[1].textContent),
    selected: () => screen.rows().findIndex((row) => row.getAttribute("aria-selected") === "true"),
    settingRows: () => [...document.querySelectorAll<HTMLElement>("#settings-list [role=option]")],
    selectedSetting: () => $("#settings-list [aria-selected=true]")?.id ?? "",
    mode: () => $("#modes [aria-pressed=true]")?.getAttribute("data-mode") ?? "",
    inSettings: () => $("#settings-button")!.getAttribute("aria-pressed") === "true",
    hints: () => text("#hints"),
    note: () => text("#settings-note"),

    keyup(key: string, init: KeyInit = {}) {
      document.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, ...init }));
    },
    type(value: string) {
      const input = screen.input();
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    move(el: Element, x: number, y: number) {
      el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, screenX: x, screenY: y }));
    },
    // Go がウィンドウを出すときと同じ。新しい番号をつけて "show" を送る。
    show(next: string) {
      token++;
      backend.emit("show", { view: next, token });
      return token;
    },
    token: () => token,
  };

  await vi.waitFor(() => {
    if (backend.listening("show") === 0) throw new Error("画面が Go のイベントを待ち始めていない");
  }, { interval: 5 });
  // 画面は起動時に1回検索してから "show" を処理する。"show" のあとの呼び出しが出るまで待つ。
  const shown = opened ?? (() => (view === "settings" ? backend.argsOf("Settings").length >= 1 : backend.argsOf("Search").length >= 2));
  screen.show(view);
  await vi.waitFor(() => {
    if (!shown()) throw new Error(`${view} が開いていない`);
  }, { interval: 5 });
  await screen.idle();
  return screen;
}

export type Screen = Awaited<ReturnType<typeof openScreen>>;

// 注釈の画面（?window=editor のウィンドウ）を開く。shot を渡すと、Go が「いま出すべき画像」としてそれを返し、
// 画面が描き終えたと知らせてくるまで待つ。null なら、Go の返事には触れず、画面がイベントを待ち始めるまで待つ。
// Go と同じく、「いま出すべき画像」は、その番号で EditorClose が呼ばれたらなくなり、screen.shot で替わる。
//
// happy-dom は canvas に描けず、要素の大きさも持たないので、canvas は描く命令を覚える代わり（canvas.ts）にして、
// 画面上の位置と倍率（display）はここで決める。press などの座標は、画面に出ている canvas の左上からの px。
export async function openEditor(backend: Backend, shot: EditorShot | null = SHOT) {
  let showing = shot;
  const closed = (token: number) => backend.argsOf("EditorClose").some(([t]) => t === token);
  if (shot) backend.handlers.EditorShot = () => (showing && !closed(showing.token) ? showing : null);
  const papers = fakeCanvas();
  document.body.innerHTML = '<div id="root"></div>';
  const dispose = render(() => <Editor />, document.getElementById("root")!);

  const canvas = $<HTMLCanvasElement>("#canvas")!;
  // zoom は、画像の 1 ピクセルが画面の何 px か。
  const display = { left: 120, top: 70, zoom: 1 };
  canvas.getBoundingClientRect = () => new DOMRect(display.left, display.top, canvas.width * display.zoom, canvas.height * display.zoom);
  // ボタンを押しているあいだの動きには、押しているボタンを添える（ブラウザと同じ）。
  let down = false;
  const field = $<HTMLTextAreaElement>("#text-input")!;
  const typing = () => !field.classList.contains(css({ display: "none" }));
  // その場所のいちばん上にある要素。打っているあいだは、入力欄が canvas の上に重なる。
  const topAt = (x: number, y: number) => {
    const { left, top, width, height } = field.style;
    const [dx, dy] = [x - (parseFloat(left) / 100) * canvas.width * display.zoom, y - (parseFloat(top) / 100) * canvas.height * display.zoom];
    return typing() && dx >= 0 && dy >= 0 && dx < parseFloat(width) && dy < parseFloat(height) ? field : canvas;
  };
  // マウスがいま乗っている要素。替わると、ブラウザは、離れた要素にだけ pointerleave を届ける（親には届かない）。
  let under: HTMLElement = canvas;
  const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) => {
    const target = topAt(x, y);
    if (target !== under) under.dispatchEvent(new PointerEvent("pointerleave", { pointerId: 7, relatedTarget: target }));
    under = target;
    const event = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: down ? 1 : 0,
      pointerId: 7,
      clientX: display.left + x,
      clientY: display.top + y,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  };
  // 見えていない入力欄には、ブラウザはフォーカスを移さない（happy-dom は移してしまう）。
  field.focus = () => {
    if (typing()) HTMLElement.prototype.focus.call(field);
  };
  const pressed = (group: string) =>
    [...document.querySelectorAll(`#toolbar [aria-label="${group}"] [aria-pressed=true]`)].map((el) => el.getAttribute("aria-label")).join(",");

  const screen = {
    ...hands,
    dispose,
    $,
    text,
    display,
    canvas,
    image: () => $<HTMLImageElement>("#shot")!,
    input: () => $<HTMLTextAreaElement>("#text-input")!,
    // 帯で選ばれているもの。
    picked: () => ({ tool: pressed("道具"), color: pressed("色"), size: pressed("太さ") }),
    canUndo: () => !$<HTMLButtonElement>("#undo")!.disabled,
    canRedo: () => !$<HTMLButtonElement>("#redo")!.disabled,
    hints: () => text("#hints"),
    // 画面の canvas にいま見えているはずの注釈。
    drawn: () => papers.of(canvas).drawn(),
    // 画面の canvas にいま見えているはずの、選んだ・つかめることを示す印。
    marks: () => papers.of(canvas).marks(),
    // 画面の canvas にいま見えているはずのものを、描いたときの色・太さ・影ごと。
    paints: () => papers.of(canvas).paints(),
    // 画面の canvas で、これまでに幅を測った文字。
    measured: () => papers.of(canvas).calls.filter((c) => c.op === "measureText").map((c) => c.args[0] as string),
    // 画面の canvas を、これまでに描き直した回数。
    redraws: () => papers.of(canvas).calls.filter((c) => c.op === "clearRect").length,
    // コピーのために作られた、いちばん新しい画像。まだ作られていなければ null。
    output() {
      const out = papers.canvases().filter((c) => c !== canvas).at(-1);
      return out ? { width: out.width, height: out.height, drawn: papers.of(out).drawn(), marks: papers.of(out).marks(), paints: papers.of(out).paints() } : null;
    },

    press(x: number, y: number, init?: PointerEventInit) {
      down = true;
      return pointer("pointerdown", x, y, init);
    },
    moveTo: (x: number, y: number, init?: PointerEventInit) => pointer("pointermove", x, y, init),
    release(x: number, y: number) {
      down = false;
      return pointer("pointerup", x, y);
    },
    cancel() {
      down = false;
      return pointer("pointercancel", 0, 0);
    },
    // ダブルクリック（2回目の pointerup のあとに届く）。
    dblclick: (x: number, y: number) =>
      canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: display.left + x, clientY: display.top + y })),
    // マウスが canvas の外へ出る。
    leave: () => [under, canvas.parentElement!].forEach((el) => el.dispatchEvent(new PointerEvent("pointerleave", { pointerId: 7 }))),
    drag(from: [number, number], to: [number, number]) {
      screen.press(...from);
      screen.moveTo(...to);
      screen.release(...to);
    },
    // 入力欄に打つ。
    write(value: string) {
      const input = screen.input();
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    // Go が次の画像を出すときと同じ。
    shot(next: EditorShot) {
      showing = next;
      backend.emit("shot", next);
    },
  };

  await vi.waitFor(() => {
    if (backend.listening("shot") === 0) throw new Error("画面が Go のイベントを待ち始めていない");
    if (shot && !backend.argsOf("EditorReady").some(([token]) => token === shot.token)) throw new Error("画像が出ていない");
  }, { timeout: 1000, interval: 5 });
  await screen.idle();
  return screen;
}

export type EditorScreen = Awaited<ReturnType<typeof openEditor>>;
