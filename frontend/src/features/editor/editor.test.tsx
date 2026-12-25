import { afterEach, describe, expect, test, vi } from "vitest";
import { css } from "../../../styled-system/css";
import type { EditorShot } from "../../api/wails";
import { SHOT, deferred, quiet } from "../../test/backend";
import { openEditor, type EditorScreen } from "../../test/screen";
import { backend } from "../../test/setup";

let screen: EditorScreen;
afterEach(() => screen?.dispose());

const NEXT: EditorShot = { id: "shot-2", url: "/plugin/screenshot/image/shot-2", width: 300, height: 200, scale: 1, token: 2 };

const RED = "#ff3b30";
const YELLOW = "#ffcc00";
const BLUE = "#0a84ff";
const WHITE = "#ffffff";

// 下のキー案内。何もないとき、注釈があるとき、文字を打っているとき。
const PLAIN = "↵コピーして閉じるesc閉じる";
const DRAWN = "↵コピーして閉じる⌘Z取り消すesc閉じる";
const TYPING = "↵確定⇧↵改行⌘+ ⌘−大きさesc入力をやめる";
// つかめる図形の上にマウスがあるとき。
const OVER = "↵コピーして閉じる⌘Z取り消すドラッグ動かすesc閉じる";
// マウスが、描き終えた矢印の先・囲いの角・打ち終えたテキストの上に、そのままあるとき。
const ON_TIP = "↵コピーして閉じる⌘Z取り消すドラッグ端を動かすesc閉じる";
const ON_CORNER = "↵コピーして閉じる⌘Z取り消すドラッグ大きさを変えるesc閉じる";
const ON_TEXT = "↵コピーして閉じる⌘Z取り消すドラッグ動かすダブルクリック打ち直すesc閉じる";
// 図形を選んでいるとき（マウスは図形の外）と、選んだ図形の上にマウスがあるとき。
// 幅に収めるため、選んでいるときは「ドラッグ 動かす」を出さない（カーソルで分かる）。
const SELECTED = "↵コピーして閉じる1〜6色を変える⌫消すesc選ぶのをやめる";
const SELECTED_OVER = SELECTED;

const letter = (name: string, init: KeyboardEventInit = {}) => screen.key(name.toLowerCase(), { code: "Key" + name, ...init });
const digit = (n: number, init: KeyboardEventInit = {}) => screen.key(String(n), { code: "Digit" + n, ...init });
// 道具や色を替えたら、画面に反映されてから次の操作をする（Solid は書き込みをまとめて反映する）。
const tool = async (name: "A" | "R" | "T") => {
  letter(name);
  await screen.settle(() => expect(screen.picked().tool).toBe({ A: "矢印", R: "囲い", T: "テキスト" }[name]));
};
const pick = async (id: string) => {
  screen.click(screen.$(id)!);
  await screen.settle(() => expect(screen.$(id)!.getAttribute("aria-pressed")).toBe("true"));
};
const menuCopy = () => {
  const event = new Event("copy", { bubbles: true, cancelable: true });
  document.dispatchEvent(event);
  return event;
};
const mousedown = (el: Element) => {
  const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  return event;
};
// 座標の計算の端数を落とす。
const round = <T,>(value: T): T =>
  JSON.parse(JSON.stringify(value, (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v)));
const drawn = () => round(screen.drawn());
const calls = (method: string) => backend.argsOf(method);
const src = () => document.querySelector("#shot")!.getAttribute("src");
const size = () => [document.querySelector<HTMLCanvasElement>("#canvas")!.width, document.querySelector<HTMLCanvasElement>("#canvas")!.height];
const ok = () => new Response(null, { status: 204 });
// happy-dom は CSS を当てないので、隠れているかは、Panda が display: none に付けるクラスで見る。
const hidden = (selector: string) => document.querySelector(selector)!.classList.contains(css({ display: "none" }));
// 画像の上のカーソル。これも、Panda が付けるクラスで見る。
const cursor = () =>
  ["crosshair", "text", "move", "grab", "nwse-resize", "nesw-resize"].filter((name) => screen.canvas.classList.contains(css({ cursor: name })));

describe("開く", () => {
  test("開くと Go に出すべき画像を聞き、画像を出してから、その番号で EditorReady を呼ぶ", async () => {
    const seen: unknown[] = [];
    backend.handlers.EditorReady = (token) => {
      seen.push({ token, src: src(), size: size() });
    };
    screen = await openEditor(backend);

    expect(backend.calls[0]).toEqual({ method: "EditorShot", args: [] });
    expect(seen).toEqual([{ token: 1, src: SHOT.url, size: [800, 600] }]);
    expect(screen.$("#frame")!.style.getPropertyValue("aspect-ratio")).toBe("800 / 600");
    expect([hidden("#frame"), hidden("#text-input")]).toEqual([false, true]);
    expect(calls("EditorClose")).toEqual([]);
  });

  test("出すべき画像がないあいだは、esc のほかのキーもマウスも効かない", async () => {
    screen = await openEditor(backend, null);
    expect(calls("EditorShot")).toEqual([[]]);

    const events = [screen.key("Enter"), screen.key("Backspace"), letter("C", { metaKey: true }), letter("R"), digit(2), menuCopy()];
    letter("T");
    await screen.idle();
    screen.press(100, 100);
    screen.drag([10, 10], [200, 100]);
    await screen.idle();

    expect(events.map((e) => e.defaultPrevented)).toEqual([false, false, false, false, false, false]);
    expect(screen.picked()).toEqual({ tool: "矢印", color: "赤", size: "中" });
    expect(screen.hints()).toBe(PLAIN);
    expect(screen.canUndo()).toBe(false);
    expect(src()).toBeNull();
    expect(size()).toEqual([1, 1]);
    expect([hidden("#frame"), hidden("#text-input")]).toEqual([true, true]);
    expect(backend.posts).toEqual([]);
    expect(calls("EditorReady")).toEqual([]);
    expect(calls("EditorClose")).toEqual([]);
  });

  test("Go に画像を聞けなかったら、何も出さない", async () => {
    const errors = quiet();
    backend.handlers.EditorShot = () => {
      throw new Error("壊れた");
    };
    screen = await openEditor(backend, null);

    expect(src()).toBeNull();
    expect(calls("EditorReady")).toEqual([]);
    expect(errors).toHaveBeenCalled();
  });

  test("Go から次の画像が届いたら、それに替えて、注釈と取り消しの履歴を捨てる。道具と色は変えない", async () => {
    screen = await openEditor(backend);
    await tool("R");
    await pick("#color-4");
    screen.drag([10, 10], [100, 100]);
    screen.drag([20, 20], [200, 100]);
    letter("Z", { metaKey: true });
    await screen.settle(() => expect([screen.canUndo(), screen.canRedo()]).toEqual([true, true]));

    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));

    expect(src()).toBe(NEXT.url);
    expect(size()).toEqual([300, 200]);
    expect(screen.$("#frame")!.style.getPropertyValue("aspect-ratio")).toBe("300 / 200");
    expect([screen.canUndo(), screen.canRedo()]).toEqual([false, false]);
    expect(drawn()).toEqual([]);
    expect(screen.hints()).toBe(PLAIN);
    expect(screen.picked()).toEqual({ tool: "囲い", color: "青", size: "中" });

    // 閉じるときは、新しいほうの番号を添える。
    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[2]]));
  });

  test("文字を打っている途中で次の画像が届いたら、打ちかけを捨てる", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(100, 100);
    screen.write("古い画像のメモ");
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));

    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));

    expect(screen.hints()).toBe(PLAIN);
    expect(screen.canUndo()).toBe(false);
    expect(drawn()).toEqual([]);
  });

  test("画像の読み込みを待ってから EditorReady を呼ぶ。待つあいだに次の画像が来たら、古い番号では呼ばない", async () => {
    const first = deferred<void>();
    vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValueOnce(first.promise).mockResolvedValue();
    backend.handlers.EditorShot = () => SHOT;
    screen = await openEditor(backend, null);
    await screen.settle(() => expect(src()).toBe(SHOT.url));
    await screen.idle();
    expect(calls("EditorReady")).toEqual([]);

    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[2]]));
    first.resolve();
    await screen.idle();

    expect(calls("EditorReady")).toEqual([[2]]);
    expect(src()).toBe(NEXT.url);
  });

  test("画像を読み込めなくても EditorReady を呼ぶ", async () => {
    vi.spyOn(HTMLImageElement.prototype, "decode").mockRejectedValue(new Error("読めない"));
    screen = await openEditor(backend);

    expect(calls("EditorReady")).toEqual([[1]]);
  });

  test("画像の読み込みが終わらなくても、1.5 秒で EditorReady を呼ぶ", async () => {
    vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValue(new Promise(() => {}));
    backend.handlers.EditorShot = () => SHOT;
    vi.useFakeTimers();
    screen = await openEditor(backend, null);

    await vi.advanceTimersByTimeAsync(1000);
    expect(calls("EditorReady")).toEqual([]);
    await vi.advanceTimersByTimeAsync(700);

    expect(calls("EditorReady")).toEqual([[1]]);
  });

  test("ウィンドウが隠れていて描画が進まなくても、EditorReady と EditorClose を呼ぶ", async () => {
    vi.spyOn(globalThis, "requestAnimationFrame").mockReturnValue(0);
    screen = await openEditor(backend);
    expect(calls("EditorReady")).toEqual([[1]]);

    screen.key("Escape");

    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
  });

  test("EditorReady が失敗しても、画面は使える", async () => {
    const errors = quiet();
    backend.handlers.EditorReady = () => {
      throw new Error("壊れた");
    };
    screen = await openEditor(backend);

    await tool("R");
    screen.drag([10, 10], [100, 100]);

    expect(drawn()).toHaveLength(1);
    expect(errors).toHaveBeenCalled();
  });

  test("画面を片づけると、Go のイベントもキーも受けなくなる", async () => {
    screen = await openEditor(backend);
    expect([backend.listening("shot"), backend.listening("editor-close")]).toEqual([1, 1]);

    screen.dispose();
    const events = [screen.key("Enter"), screen.key("Escape"), menuCopy(), mousedown(document.body)];
    await screen.idle();

    expect([backend.listening("shot"), backend.listening("editor-close")]).toEqual([0, 0]);
    expect(events.map((e) => e.defaultPrevented)).toEqual([false, false, false, false]);
    expect(backend.posts).toEqual([]);
    expect(calls("EditorClose")).toEqual([]);
  });
});

describe("道具・色・太さ", () => {
  test("帯には、道具・色・太さ・やり直し・コピーが並ぶ。はじめは矢印・赤・中", async () => {
    screen = await openEditor(backend);

    const labels = (group: string) =>
      [...document.querySelectorAll(`#toolbar [aria-label="${group}"] button`)].map((el) => `${el.id}:${el.getAttribute("aria-label")}`);
    expect(labels("道具")).toEqual(["tool-arrow:矢印", "tool-rect:囲い", "tool-text:テキスト"]);
    expect(labels("色")).toEqual(["color-1:赤", "color-2:黄", "color-3:緑", "color-4:青", "color-5:黒", "color-6:白"]);
    expect(labels("太さ")).toEqual(["size-1:小", "size-2:中", "size-3:大"]);
    expect(labels("やり直し")).toEqual(["undo:取り消す", "redo:やり直す"]);
    expect(screen.text("#copy").trim()).toBe("コピー");
    expect(screen.image().alt).toBe("スクリーンショット");
    expect(screen.input().getAttribute("aria-label")).toBe("テキスト");

    expect(screen.picked()).toEqual({ tool: "矢印", color: "赤", size: "中" });
    expect([screen.canUndo(), screen.canRedo()]).toEqual([false, false]);
    expect(screen.hints()).toBe(PLAIN);
  });

  test("ボタンを押すと、道具・色・太さが替わる", async () => {
    screen = await openEditor(backend);

    screen.click(screen.$("#tool-text")!);
    screen.click(screen.$("#color-3")!);
    screen.click(screen.$("#size-3")!);
    await screen.settle(() => expect(screen.picked()).toEqual({ tool: "テキスト", color: "緑", size: "大" }));

    screen.click(screen.$("#tool-arrow")!);
    screen.click(screen.$("#color-6")!);
    screen.click(screen.$("#size-1")!);
    await screen.settle(() => expect(screen.picked()).toEqual({ tool: "矢印", color: "白", size: "小" }));
  });

  test("テキストの道具のあいだだけ、画像の上のカーソルを文字用にする", async () => {
    screen = await openEditor(backend);
    expect(cursor()).toEqual(["crosshair"]);

    await tool("T");
    expect(cursor()).toEqual(["text"]);
    await tool("R");
    expect(cursor()).toEqual(["crosshair"]);
  });

  test("A・R・T で道具を、1〜6 で色を替える。キーの場所で読むので、かな入力でも効く", async () => {
    screen = await openEditor(backend);

    for (const [name, tool] of [["R", "囲い"], ["T", "テキスト"], ["A", "矢印"]]) {
      expect(letter(name).defaultPrevented).toBe(true);
      await screen.settle(() => expect(screen.picked().tool).toBe(tool));
    }
    const names = ["赤", "黄", "緑", "青", "黒", "白"];
    for (const n of [6, 5, 4, 3, 2, 1]) {
      expect(digit(n).defaultPrevented).toBe(true);
      await screen.settle(() => expect(screen.picked().color).toBe(names[n - 1]));
    }

    screen.key("す", { code: "KeyR" });
    await screen.settle(() => expect(screen.picked().tool).toBe("囲い"));
  });

  test("修飾キーを押しているときと、色のない数字では替えない", async () => {
    screen = await openEditor(backend);

    const events = [
      letter("R", { shiftKey: true }),
      letter("R", { metaKey: true }),
      letter("T", { ctrlKey: true }),
      letter("T", { altKey: true }),
      digit(2, { shiftKey: true }),
      digit(2, { metaKey: true }),
      digit(7),
      digit(9),
      screen.key("0", { code: "Digit0" }),
      screen.key("r", { code: "KeyQ" }),
    ];
    await screen.idle();

    expect(events.map((e) => e.defaultPrevented)).toEqual(events.map(() => false));
    expect(screen.picked()).toEqual({ tool: "矢印", color: "赤", size: "中" });
  });
});

describe("矢印と囲い", () => {
  test("矢印: 押した所から離した所へ向かう矢印を、選んでいる色で描く", async () => {
    screen = await openEditor(backend);
    const capture = vi.spyOn(screen.canvas, "setPointerCapture");

    screen.drag([100, 100], [300, 250]);

    expect(drawn()).toEqual([expect.objectContaining({ kind: "path", tail: [100, 100], tip: [300, 250], color: RED })]);
    expect(capture).toHaveBeenCalledWith(7);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, false]);
    await screen.settle(() => expect(screen.hints()).toBe(ON_TIP));
  });

  test("囲い: 押した所と離した所を角にした四角を描く。左上へ引いても同じ", async () => {
    screen = await openEditor(backend);
    await tool("R");

    screen.drag([300, 200], [100, 80]);
    screen.drag([400, 300], [500, 420]);

    expect(drawn()).toEqual([
      { kind: "rect", x: 100, y: 80, w: 200, h: 120, color: RED, width: 5 },
      { kind: "rect", x: 400, y: 300, w: 100, h: 120, color: RED, width: 5 },
    ]);
  });

  test("押したときに選んでいた色と太さで描く。あとから替えても、描いたものは変わらない", async () => {
    screen = await openEditor(backend);
    await tool("R");
    await pick("#color-4");
    await pick("#size-3");
    screen.drag([10, 10], [110, 60]);

    await pick("#color-2");
    await pick("#size-1");
    screen.drag([200, 200], [300, 260]);

    expect(drawn()).toEqual([
      { kind: "rect", x: 10, y: 10, w: 100, h: 50, color: BLUE, width: 8 },
      { kind: "rect", x: 200, y: 200, w: 100, h: 60, color: YELLOW, width: 3 },
    ]);
  });

  test("矢印も、太さの小・中・大で太くなる", async () => {
    screen = await openEditor(backend);

    for (const [id, y] of [["#size-1", 100], ["#size-2", 200], ["#size-3", 300]] as const) {
      await pick(id);
      screen.drag([100, y], [500, y]);
    }

    const widths = screen.drawn().map((d) => (d.kind === "path" ? d.width : 0));
    expect(round(widths.map((w) => w / widths[0]))).toEqual(round([1, 5 / 3, 8 / 3]));
  });

  test("引いている途中の形も描く。離すまでは、取り消せる注釈にはならない", async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.moveTo(30, 30);
    await screen.idle();
    expect(drawn()).toEqual([]);

    screen.press(50, 60);
    screen.moveTo(150, 100);
    await screen.settle(() => expect(drawn()).toEqual([{ kind: "rect", x: 50, y: 60, w: 100, h: 40, color: RED, width: 5 }]));
    expect(screen.canUndo()).toBe(false);

    screen.moveTo(250, 160);
    await screen.settle(() => expect(drawn()).toEqual([{ kind: "rect", x: 50, y: 60, w: 200, h: 100, color: RED, width: 5 }]));
    screen.release(250, 160);

    expect(drawn()).toEqual([{ kind: "rect", x: 50, y: 60, w: 200, h: 100, color: RED, width: 5 }]);
    expect(screen.canUndo()).toBe(true);
  });

  test("離した場所が最後に動かした場所と違っても、離した場所までを図形にする", async () => {
    screen = await openEditor(backend);
    await tool("R");

    screen.press(100, 100);
    screen.moveTo(200, 150);
    screen.release(300, 200);
    expect(drawn()).toEqual([{ kind: "rect", x: 100, y: 100, w: 200, h: 100, color: RED, width: 5 }]);

    // 動いたという知らせが 1 つもなくても、離した場所まで引いたことにする。
    await tool("A");
    screen.press(100, 300);
    screen.release(300, 400);
    expect(drawn()[1]).toMatchObject({ kind: "path", tail: [100, 300], tip: [300, 400] });
  });

  test("縮めて出している画像では、画面の位置を画像のピクセルに直す。太さは画面で選んだとおりに見える", async () => {
    screen = await openEditor(backend);
    screen.display.zoom = 0.5;
    await tool("R");

    screen.drag([50, 40], [150, 100]);
    await tool("A");
    screen.drag([10, 20], [110, 20]);

    expect(drawn()).toEqual([
      { kind: "rect", x: 100, y: 80, w: 200, h: 120, color: RED, width: 10 },
      expect.objectContaining({ kind: "path", tail: [20, 40], tip: [220, 40] }),
    ]);
  });

  test("画面で 4px に満たない動きは、注釈にしない。囲いは縦横の長いほう、矢印は長さで比べる", async () => {
    screen = await openEditor(backend);
    screen.display.zoom = 0.5;
    await tool("R");

    screen.press(100, 100);
    screen.release(100, 100);
    screen.drag([100, 100], [103, 103]);
    screen.drag([100, 100], [97, 97]);
    expect(screen.canUndo()).toBe(false);
    expect(drawn()).toEqual([]);

    screen.drag([100, 100], [104, 100]);
    expect(drawn()).toEqual([{ kind: "rect", x: 200, y: 200, w: 8, h: 0, color: RED, width: 10 }]);

    await tool("A");
    screen.drag([200, 100], [202, 102]);
    expect(drawn()).toHaveLength(1);
    screen.drag([200, 100], [203, 103]);
    expect(drawn()).toHaveLength(2);
  });

  test("左ボタンでなければ描かない", async () => {
    screen = await openEditor(backend);
    await tool("R");

    screen.press(50, 50, { button: 2 });
    screen.moveTo(200, 200);
    screen.release(200, 200);
    await screen.idle();

    expect(screen.canUndo()).toBe(false);
    expect(drawn()).toEqual([]);
  });

  test("引いている途中の esc は、引くのをやめるだけで、閉じない", async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([10, 10], [60, 60]);
    screen.press(100, 100);
    screen.moveTo(300, 300);
    await screen.settle(() => expect(drawn()).toHaveLength(2));

    expect(screen.key("Escape").defaultPrevented).toBe(true);
    expect(drawn()).toHaveLength(1);
    screen.moveTo(350, 350);
    screen.release(350, 350);
    await screen.idle();

    expect(drawn()).toHaveLength(1);
    expect(calls("EditorClose")).toEqual([]);

    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
  });

  test("引いている途中の ⌘Z では、何も取り消さない。そのまま引き続けられる", async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([10, 10], [60, 60]);
    screen.press(100, 100);
    screen.moveTo(300, 300);
    await screen.settle(() => expect(drawn()).toHaveLength(2));

    letter("Z", { metaKey: true });
    expect(drawn()).toHaveLength(2);
    screen.moveTo(350, 350);
    screen.release(350, 350);
    await screen.idle();

    expect(drawn()).toEqual([expect.objectContaining({ x: 10, y: 10 }), expect.objectContaining({ x: 100, y: 100, w: 250, h: 250 })]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, false]);
  });

  test.each(["↵", "⌘C", "メニューのコピー"])("引いている途中の %s では、コピーも閉じることもしない。離してからは、見えているとおりにコピーする", async (how) => {
    const copies: Record<string, () => unknown> = { "↵": () => screen.key("Enter"), "⌘C": () => letter("C", { metaKey: true }), "メニューのコピー": menuCopy };
    screen = await openEditor(backend);
    await tool("R");
    screen.press(100, 100);
    screen.moveTo(300, 300);

    copies[how]();
    await screen.idle();
    expect(backend.posts).toEqual([]);

    screen.release(300, 300);
    copies[how]();
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    expect(screen.output()!.drawn.slice(1)).toEqual([{ kind: "rect", x: 100, y: 100, w: 200, h: 200, color: RED, width: 5 }]);
  });

  test("ポインタの操作が打ち切られたら、引いていた形を捨てる", async () => {
    screen = await openEditor(backend);
    screen.press(100, 100);
    screen.moveTo(300, 300);
    await screen.settle(() => expect(drawn()).toHaveLength(1));

    screen.cancel();
    expect(drawn()).toEqual([]);
    screen.release(300, 300);

    expect(screen.canUndo()).toBe(false);
  });
});

describe("テキスト", () => {
  // 入力欄の位置と大きさ。left・top は画像に対する %、ほかは px。
  const box = () => {
    const style = screen.input().style;
    const n = (name: string) => Math.round(parseFloat(style.getPropertyValue(name)) * 1000) / 1000;
    return { left: n("left"), top: n("top"), width: n("width"), height: n("height"), font: n("font-size") };
  };

  test("テキストの道具で押すと、そこに入力欄が出て、打てるようになる", async () => {
    screen = await openEditor(backend);
    await tool("T");

    screen.press(200, 150);

    await screen.settle(() => expect(screen.hints()).toBe(TYPING));
    expect(hidden("#text-input")).toBe(false);
    expect(document.activeElement).toBe(screen.input());
    expect(screen.input().value).toBe("");
    // 押した所が、1行目（24px × 1.3）の縦の中央になる。
    expect(box()).toEqual({ left: 25, top: round(((150 - 15.6) / 600) * 100), width: 24, height: 31.2, font: 24 });
    expect(screen.input().style.color).toBe(RED);
    expect(screen.canUndo()).toBe(false);
  });

  test("入力欄は、打った文字の幅と行数に合わせて広がる", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);

    // canvas の代わりは、1文字の幅を文字の大きさの半分として返す。入力欄は、それに1文字ぶんの余白を足す。
    screen.write("abcd");
    await screen.settle(() => expect(box()).toMatchObject({ width: 4 * 12 + 24, height: 31.2 }));
    screen.write("abcd\nabcdefgh\nab");
    await screen.settle(() => expect(box()).toMatchObject({ width: 8 * 12 + 24, height: 93.6 }));
  });

  test("↵ で確定すると、入力欄のあった所に、選んでいる色と大きさの文字が入る", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("ここを見る");

    expect(screen.key("Enter").defaultPrevented).toBe(true);

    // canvas の代わりは、文字の上端をベースラインから大きさの 0.9 倍としている。行の中央が 150 なら、ベースラインは 150 + 24 × 0.4。
    expect(drawn()).toEqual([{ kind: "text", text: "ここを見る", x: 200, y: 159.6, color: RED, outline: WHITE, size: 24 }]);
    expect(screen.canUndo()).toBe(true);
    await screen.settle(() => expect(screen.hints()).toBe(ON_TEXT));
    expect(hidden("#text-input")).toBe(true);
  });

  test("複数行は行ごとに並べ、末尾の空白と改行は落とす", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("  1行目\n2 行目 \n\n ");

    screen.key("Enter");

    expect(drawn().map((d) => (d.kind === "text" ? [d.text, d.x, d.y] : d))).toEqual([
      ["  1行目", 200, 159.6],
      ["2 行目", 200, 190.8],
    ]);
  });

  test("確定した直後に ⇧↵ を押しても、コピーして閉じたりしない", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("メモ");
    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe(ON_TEXT));

    const event = screen.key("Enter", { shiftKey: true });
    await screen.idle();

    expect(event.defaultPrevented).toBe(false);
    expect(backend.posts).toEqual([]);
    expect(calls("EditorClose")).toEqual([]);
    expect(drawn()).toHaveLength(1);
  });

  test("⇧↵ は改行のために残し、確定しない", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("a");
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));

    const event = screen.key("Enter", { shiftKey: true });
    await screen.idle();

    expect(event.defaultPrevented).toBe(false);
    expect(screen.hints()).toBe(TYPING);
    expect(screen.canUndo()).toBe(false);
  });

  test("esc は入力をやめるだけで、閉じない。打った文字は残さない", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("やめる");
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));

    expect(screen.key("Escape").defaultPrevented).toBe(true);
    await screen.settle(() => expect(screen.hints()).toBe(PLAIN));
    await screen.idle();

    expect(hidden("#text-input")).toBe(true);
    expect(screen.canUndo()).toBe(false);
    expect(drawn()).toEqual([]);
    expect(calls("EditorClose")).toEqual([]);

    // 次に押した所の入力欄は、空から始まる。
    screen.press(300, 300);
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));
    expect(screen.input().value).toBe("");
    screen.key("Escape");
    await screen.settle(() => expect(screen.hints()).toBe(PLAIN));

    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
  });

  test("空白だけなら、確定しても何も入れない", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("  \n ");

    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe(PLAIN));

    expect(screen.canUndo()).toBe(false);
    expect(drawn()).toEqual([]);
  });

  test("日本語入力の変換中は、↵ と esc を IME に任せる", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("へんかん");
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));

    const events = [
      screen.key("Enter", { isComposing: true }),
      screen.key("Escape", { isComposing: true }),
      screen.key("Enter", { keyCode: 229 }),
      screen.key("Escape", { keyCode: 229 }),
    ];
    await screen.idle();

    expect(events.map((e) => e.defaultPrevented)).toEqual([false, false, false, false]);
    expect(screen.hints()).toBe(TYPING);
    expect(screen.canUndo()).toBe(false);

    screen.key("Enter");
    expect(drawn()).toEqual([expect.objectContaining({ kind: "text", text: "へんかん" })]);
  });

  test("打っているあいだは、道具・色・取り消し・コピーのキーを入力欄に任せる", async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([10, 10], [100, 100]);
    await tool("T");
    screen.press(200, 150);
    screen.write("ra1");
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));

    const events = [
      letter("R"),
      letter("A"),
      digit(2),
      screen.key("Backspace"),
      screen.key("Delete"),
      letter("Z", { metaKey: true }),
      letter("Z", { metaKey: true, shiftKey: true }),
      letter("C", { metaKey: true }),
      menuCopy(),
    ];
    await screen.idle();

    expect(events.map((e) => e.defaultPrevented)).toEqual(events.map(() => false));
    expect(screen.picked()).toEqual({ tool: "テキスト", color: "赤", size: "中" });
    expect(screen.hints()).toBe(TYPING);
    expect(drawn()).toHaveLength(1);
    expect(backend.posts).toEqual([]);
    expect(calls("EditorClose")).toEqual([]);
  });

  test("打っている途中でほかの場所を押すと、そこまでを確定して、押した所で次を打ち始める", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("一つ目");

    screen.press(400, 300);

    expect(drawn()).toEqual([expect.objectContaining({ kind: "text", text: "一つ目", x: 200 })]);
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));
    expect(screen.input().value).toBe("");
    expect(box()).toMatchObject({ left: 50, top: round(((300 - 15.6) / 600) * 100) });
    expect(document.activeElement).toBe(screen.input());
  });

  test("打っている途中で道具を替えて引くと、文字を確定してから、その道具で描く", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("メモ");
    await pick("#tool-rect");
    expect(screen.hints()).toBe(TYPING);

    screen.drag([300, 300], [400, 380]);

    expect(drawn()).toEqual([
      expect.objectContaining({ kind: "text", text: "メモ" }),
      { kind: "rect", x: 300, y: 300, w: 100, h: 80, color: RED, width: 5 },
    ]);
    await screen.settle(() => expect(screen.hints()).toBe(ON_CORNER));
  });

  test("文字の大きさは、太さの小・中・大で 16・24・36px。縮めて出している画像でも、画面ではその大きさに見える", async () => {
    screen = await openEditor(backend);
    screen.display.zoom = 0.5;
    await tool("T");
    await pick("#size-3");

    screen.press(100, 100);
    screen.write("大きい");
    // 画像では (200, 200)。入力欄は画面の 36px、行の高さは 36 × 1.3。
    await screen.settle(() =>
      expect(box()).toEqual({ left: 25, top: round(((200 - 23.4 / 0.5) / 600) * 100), width: 3 * 18 + 36, height: 46.8, font: 36 }),
    );
    screen.key("Enter");

    expect(drawn()).toEqual([expect.objectContaining({ kind: "text", text: "大きい", x: 200, size: 72 })]);

    // 打っている途中で大きさを替えると、入力欄もその大きさになる。押した所（画像の 200, 400）は、行の中央のまま。
    screen.press(100, 200);
    screen.write("小さい");
    screen.click(screen.$("#size-1")!);
    await screen.settle(() =>
      expect(box()).toMatchObject({ top: round(((400 - 10.4 / 0.5) / 600) * 100), width: 3 * 8 + 16, height: 20.8, font: 16 }),
    );
    screen.key("Enter");

    expect(drawn()[1]).toMatchObject({ kind: "text", text: "小さい", x: 200, y: 400 + 32 * 0.4, size: 32 });
  });

  test("打っている途中で文字の大きさを替えても、押した所が 1 行目の縦の中央のまま", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("メモ");
    await screen.settle(() => expect(box()).toMatchObject({ top: round(((150 - 15.6) / 600) * 100), font: 24 }));

    await pick("#size-3");
    await screen.settle(() => expect(box()).toMatchObject({ left: 25, top: round(((150 - 23.4) / 600) * 100), font: 36 }));
    screen.key("Enter");

    // 行の中央が 150 のまま。canvas の代わりでは、ベースラインは 150 + 36 × 0.4。
    expect(drawn()).toEqual([expect.objectContaining({ kind: "text", text: "メモ", x: 200, y: 164.4, size: 36 })]);
  });

  test("色は確定したときに選んでいるもの。明るい色の文字には暗い縁、ほかには白い縁を付ける", async () => {
    screen = await openEditor(backend);
    await tool("T");
    const DARK = "rgba(0, 0, 0, 0.75)";

    screen.press(100, 100);
    screen.write("色");
    await screen.settle(() => expect(screen.input().style.color).toBe(RED));
    expect(screen.input().style.textShadow).toContain(WHITE);
    screen.click(screen.$("#color-6")!);
    await screen.settle(() => expect(screen.input().style.color).toBe(WHITE));
    expect(screen.input().style.textShadow).toContain(DARK);
    expect(screen.input().style.textShadow).not.toContain(WHITE);
    screen.key("Enter");
    expect(drawn()).toEqual([expect.objectContaining({ text: "色", color: WHITE, outline: DARK })]);

    const outlines: string[] = [];
    for (const n of [1, 2, 3, 4, 5, 6]) {
      await pick("#color-" + n);
      screen.press(100, 100 + n * 40);
      screen.write("色");
      screen.key("Enter");
      const last = screen.drawn().at(-1)!;
      outlines.push(last.kind === "text" ? last.outline : "");
    }
    expect(outlines).toEqual([WHITE, DARK, WHITE, WHITE, WHITE, DARK]);
  });

  test("入力欄のほかを押しても、入力欄からフォーカスを外させない", async () => {
    screen = await openEditor(backend);

    expect(mousedown(screen.canvas).defaultPrevented).toBe(true);
    expect(mousedown(screen.$("#tool-rect")!).defaultPrevented).toBe(true);
    expect(mousedown(screen.$("#hints")!).defaultPrevented).toBe(true);
    expect(mousedown(screen.input()).defaultPrevented).toBe(false);
  });
});

describe("動かす", () => {
  const RECT = { kind: "rect", x: 100, y: 100, w: 200, h: 100, color: RED, width: 5 };
  // 囲いを 1 つ置く。左の辺の (100, 150) をつかめる。
  const boxed = async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([100, 100], [300, 200]);
    expect(drawn()).toEqual([RECT]);
  };

  test("置いた図形の上で押して引くと、新しく描かずに、その図形が動く。動かしたことも取り消せる", async () => {
    await boxed();
    const capture = vi.spyOn(screen.canvas, "setPointerCapture");

    screen.press(100, 150);
    expect(capture).toHaveBeenCalledWith(7);
    screen.moveTo(160, 130);
    // 引いている途中も、動かした先に描く。
    await screen.settle(() => expect(drawn()).toEqual([{ ...RECT, x: 160, y: 80 }]));
    screen.moveTo(180, 170);
    screen.release(180, 170);

    expect(drawn()).toEqual([{ ...RECT, x: 180, y: 120 }]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, false]);

    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([RECT]);
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([false, true]);
    letter("Z", { metaKey: true, shiftKey: true });
    letter("Z", { metaKey: true, shiftKey: true });
    expect(drawn()).toEqual([{ ...RECT, x: 180, y: 120 }]);
  });

  test("どの道具を選んでいても動かせる。矢印は両端が、テキストは文字ごと動く", async () => {
    screen = await openEditor(backend);
    screen.drag([100, 300], [300, 300]);
    await tool("T");
    screen.press(400, 100);
    screen.write("メモ");
    screen.key("Enter");
    expect(drawn()).toEqual([
      expect.objectContaining({ kind: "path", tail: [100, 300], tip: [300, 300] }),
      expect.objectContaining({ kind: "text", text: "メモ", x: 400, y: 109.6 }),
    ]);

    // テキストの道具のまま、矢印の軸をつかむ。入力欄は出ない。
    screen.drag([200, 300], [250, 340]);
    await screen.idle();
    expect(screen.hints()).not.toBe(TYPING);
    expect(hidden("#text-input")).toBe(true);

    // 囲いの道具で、文字をつかむ。
    await tool("R");
    screen.drag([410, 100], [310, 150]);

    expect(drawn()).toEqual([
      expect.objectContaining({ kind: "path", tail: [150, 340], tip: [350, 340] }),
      expect.objectContaining({ kind: "text", text: "メモ", x: 300, y: 159.6 }),
    ]);
  });

  test("囲いは枠の線だけをつかめる。中で押すと、選んでいる道具で新しく描きはじめる", async () => {
    await boxed();

    screen.drag([200, 150], [260, 180]);
    expect(drawn()).toEqual([RECT, { ...RECT, x: 200, y: 150, w: 60, h: 30 }]);

    await tool("T");
    screen.press(150, 150);
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));
    expect(drawn()).toHaveLength(2);
  });

  test("線から画面の 6px までをつかめる。縮めて出していても、画面の px で決まる", async () => {
    screen = await openEditor(backend);
    screen.display.zoom = 0.5;
    await tool("R");
    screen.drag([100, 100], [300, 200]);
    // 画面では線の太さ 5px。左の辺の外側は、線の半分 2.5px ＋ 6px までがつかめる。
    const box = { kind: "rect", x: 200, y: 200, w: 400, h: 200, color: RED, width: 10 };
    expect(drawn()).toEqual([box]);

    screen.drag([92, 150], [112, 150]);
    expect(drawn()).toEqual([{ ...box, x: 240 }]);

    // 動かした先の左の辺は、画面の 120。そこから 10px 外は、もうつかめない（新しい囲いになる）。
    screen.drag([110, 150], [60, 120]);
    expect(drawn()).toEqual([{ ...box, x: 240 }, expect.objectContaining({ kind: "rect", x: 120, y: 240, w: 100, h: 60 })]);
  });

  test("重なっている所では、あとから描いたほうをつかむ。描いた順（重なりの上下）は変えない", async () => {
    await boxed();
    // 2つ目は、1つ目の左の辺の上に角が来るように、右下から引く。
    screen.drag([250, 300], [100, 150]);
    const second = { ...RECT, x: 100, y: 150, w: 150, h: 150 };
    expect(drawn()).toEqual([RECT, second]);

    // 2つの左の辺が重なる所（どちらの角からも離れた所）をつかむ。
    screen.drag([100, 175], [130, 215]);
    expect(drawn()).toEqual([RECT, { ...second, x: 130, y: 190 }]);

    // 1つ目だけの所をつかめば、1つ目が動く。
    screen.drag([100, 120], [90, 120]);
    expect(drawn()).toEqual([{ ...RECT, x: 90 }, { ...second, x: 130, y: 190 }]);
  });

  test("押しただけと、画面で 3px に満たない動きでは動かさず、取り消しの履歴も変えない", async () => {
    await boxed();
    screen.drag([400, 400], [500, 500]);
    letter("Z", { metaKey: true });
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, true]);

    screen.press(100, 150);
    screen.release(100, 150);
    screen.drag([100, 150], [102, 152]);
    await screen.idle();

    expect(drawn()).toEqual([RECT]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, true]);

    // 3px 動かせば動き、やり直せるものは捨てる。
    screen.drag([100, 150], [103, 150]);
    expect(drawn()).toEqual([{ ...RECT, x: 103 }]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, false]);
  });

  test("3px は画面の px で比べる。縮めて出していても同じ", async () => {
    screen = await openEditor(backend);
    screen.display.zoom = 0.5;
    await tool("R");
    screen.drag([100, 100], [300, 200]);
    const box = { kind: "rect", x: 200, y: 200, w: 400, h: 200, color: RED, width: 10 };

    screen.drag([100, 150], [102, 150]);
    expect(drawn()).toEqual([box]);

    screen.drag([100, 150], [103, 150]);
    expect(drawn()).toEqual([{ ...box, x: 206 }]);
  });

  test("動かすときも、離した場所までを動かした先にする", async () => {
    await boxed();

    screen.press(100, 150);
    screen.moveTo(120, 150);
    screen.release(160, 190);
    expect(drawn()).toEqual([{ ...RECT, x: 160, y: 140 }]);

    // 動いたという知らせがなくても、3px 以上離れた所で離せば動く。満たなければ動かない。
    screen.press(160, 190);
    screen.release(170, 190);
    expect(drawn()).toEqual([{ ...RECT, x: 170, y: 140 }]);
    screen.press(170, 190);
    screen.release(172, 190);
    expect(drawn()).toEqual([{ ...RECT, x: 170, y: 140 }]);
  });

  test("いったん動きはじめたら、元の場所の近くへ戻しても付いてくる", async () => {
    await boxed();

    screen.press(100, 150);
    screen.moveTo(140, 150);
    screen.moveTo(101, 150);
    screen.release(101, 150);

    expect(drawn()).toEqual([{ ...RECT, x: 101 }]);
  });

  test("動かしている途中の esc は、元の場所に戻すだけで、閉じない", async () => {
    await boxed();
    screen.press(100, 150);
    screen.moveTo(300, 300);
    await screen.settle(() => expect(drawn()).toEqual([{ ...RECT, x: 300, y: 250 }]));

    expect(screen.key("Escape").defaultPrevented).toBe(true);
    expect(drawn()).toEqual([RECT]);
    screen.moveTo(350, 350);
    screen.release(350, 350);
    await screen.idle();

    expect(drawn()).toEqual([RECT]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, false]);
    expect(calls("EditorClose")).toEqual([]);

    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
  });

  test("ポインタの操作が打ち切られたら、動かしていた図形を元に戻す", async () => {
    await boxed();
    screen.press(100, 150);
    screen.moveTo(300, 300);
    await screen.settle(() => expect(drawn()).toEqual([{ ...RECT, x: 300, y: 250 }]));

    screen.cancel();
    expect(drawn()).toEqual([RECT]);
    screen.release(300, 300);

    expect(drawn()).toEqual([RECT]);
  });

  test("動かしている途中の ⌘Z と ⌫ では、何も起きない。そのまま動かせる", async () => {
    await boxed();
    screen.drag([400, 400], [500, 500]);
    const second = { ...RECT, x: 400, y: 400, w: 100, h: 100 };
    // 別の図形を選んでおく。
    screen.press(400, 450);
    screen.release(400, 450);
    screen.press(100, 150);
    screen.moveTo(160, 150);
    await screen.settle(() => expect(drawn()[0]).toEqual({ ...RECT, x: 160 }));

    letter("Z", { metaKey: true });
    screen.key("Backspace");
    expect(drawn()).toEqual([{ ...RECT, x: 160 }, second]);
    screen.moveTo(200, 150);
    screen.release(200, 150);
    await screen.idle();

    expect(drawn()).toEqual([{ ...RECT, x: 200 }, second]);
  });

  test("画像の外まで引いても、つかんだ場所は端から画面の 16px 内側にとどまる", async () => {
    screen = await openEditor(backend);
    screen.display.zoom = 0.5;
    await tool("R");
    screen.drag([100, 100], [200, 150]);
    const box = { kind: "rect", x: 200, y: 200, w: 200, h: 100, color: RED, width: 10 };
    expect(drawn()).toEqual([box]);

    // つかむのは画像の (200, 250)。画面の 16px は、画像の 32 ピクセル。
    screen.press(100, 125);
    screen.moveTo(-300, -300);
    await screen.settle(() => expect(drawn()).toEqual([{ ...box, x: 32, y: -18 }]));
    screen.moveTo(1000, 1000);
    await screen.settle(() => expect(drawn()).toEqual([{ ...box, x: 768, y: 518 }]));
    screen.release(1000, 1000);

    expect(drawn()).toEqual([{ ...box, x: 768, y: 518 }]);
  });

  test("はじめから端にある図形は、つかんだ場所より外へ出さないだけで、内側へは飛ばさない", async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([5, 100], [100, 5]);
    const box = { kind: "rect", x: 5, y: 5, w: 95, h: 95, color: RED, width: 5 };
    expect(drawn()).toEqual([box]);

    screen.drag([5, 50], [-50, 60]);

    expect(drawn()).toEqual([{ ...box, y: 15 }]);
  });

  test("つかめる図形の上にマウスを置くと、動かせることを案内とカーソルで示す。外れると消える", async () => {
    await boxed();
    // 描き終えると、マウスを動かさなくても、いまマウスの下にある角の案内が出る。
    await screen.settle(() => expect(screen.hints()).toBe(ON_CORNER));
    expect(cursor()).toEqual(["nwse-resize"]);

    screen.moveTo(100, 150);
    await screen.settle(() => expect(screen.hints()).toBe(OVER));
    expect(cursor()).toEqual(["move"]);

    // 囲いの中は、つかめない。
    screen.moveTo(200, 150);
    await screen.settle(() => expect(screen.hints()).toBe(DRAWN));
    expect(cursor()).toEqual(["crosshair"]);

    // テキストの道具でも、図形の上では動かすカーソルになる。
    await tool("T");
    expect(cursor()).toEqual(["text"]);
    screen.moveTo(300, 150);
    await screen.settle(() => expect(cursor()).toEqual(["move"]));

    screen.leave();
    await screen.settle(() => expect(screen.hints()).toBe(DRAWN));
    expect(cursor()).toEqual(["text"]);

    // ボタンを押したままの動きでは、示さない。
    screen.moveTo(100, 150, { buttons: 1 });
    await screen.idle();
    expect(screen.hints()).toBe(DRAWN);
  });

  test("図形をつかむと、その場で案内とカーソルが動かす用になる", async () => {
    await boxed();

    screen.press(100, 150);

    await screen.settle(() => expect(screen.hints()).toBe(OVER));
    expect(cursor()).toEqual(["move"]);
  });

  test("図形の上にマウスを置いたまま次の画像が届いたり、閉じたりしたら、案内とカーソルを戻す", async () => {
    await boxed();
    screen.moveTo(100, 150);
    await screen.settle(() => expect(screen.hints()).toBe(OVER));

    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    expect(screen.hints()).toBe(PLAIN);
    expect(cursor()).toEqual(["crosshair"]);

    screen.drag([50, 50], [150, 120]);
    screen.moveTo(50, 80);
    await screen.settle(() => expect(screen.hints()).toBe(OVER));
    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[2]]));
    expect(screen.hints()).toBe(PLAIN);
    expect(cursor()).toEqual(["crosshair"]);
  });

  test("文字を打っている途中で図形をつかむと、打った文字を確定してから動かす", async () => {
    await boxed();
    await tool("T");
    screen.press(400, 300);
    screen.write("メモ");

    screen.drag([100, 150], [120, 150]);

    expect(drawn()).toEqual([{ ...RECT, x: 120 }, expect.objectContaining({ kind: "text", text: "メモ", x: 400 })]);
    // 動かした図形は、選んだままになる。
    await screen.settle(() => expect(screen.hints()).toBe(SELECTED_OVER));
    expect(hidden("#text-input")).toBe(true);
  });

  test("動かした図形は、動かした先でコピーされる", async () => {
    await boxed();
    screen.drag([100, 150], [400, 350]);

    screen.key("Enter");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    expect(round(screen.output()!.drawn.slice(1))).toEqual([{ ...RECT, x: 400, y: 300 }]);
  });

  test("送っている最中は、図形をつかめず、動かせるという案内も出さない", async () => {
    const sending = deferred<Response>();
    backend.respond = () => sending.promise;
    await boxed();
    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(1));

    screen.moveTo(100, 150);
    await screen.idle();
    expect(screen.hints()).toBe(DRAWN);
    expect(cursor()).toEqual(["crosshair"]);

    screen.drag([100, 150], [200, 250]);
    await screen.idle();
    expect(drawn()).toEqual([RECT]);
  });
});

describe("形を変える", () => {
  const ARROW = { kind: "path", tail: [100, 300], tip: [300, 300] };
  const RECT = { kind: "rect", x: 100, y: 100, w: 200, h: 100, color: RED, width: 5 };
  const arrowed = async () => {
    screen = await openEditor(backend);
    screen.drag([100, 300], [300, 300]);
    expect(drawn()).toEqual([expect.objectContaining(ARROW)]);
  };
  const boxed = async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([100, 100], [300, 200]);
    expect(drawn()).toEqual([RECT]);
  };

  test("矢印の先をつかむと、先だけが動く。根元はそのまま。変えたことも取り消せる", async () => {
    await arrowed();

    screen.moveTo(300, 300);
    await screen.settle(() => expect(screen.hints()).toBe("↵コピーして閉じる⌘Z取り消すドラッグ端を動かすesc閉じる"));
    expect(cursor()).toEqual(["grab"]);

    // つまみの中心から少し離れた所をつかんでも、先は飛ばずに、引いたぶんだけ動く。
    screen.press(296, 302);
    screen.moveTo(320, 280);
    await screen.settle(() => expect(drawn()).toEqual([expect.objectContaining({ tail: [100, 300], tip: [324, 278] })]));
    screen.moveTo(346, 252);
    screen.release(346, 252);

    expect(drawn()).toEqual([expect.objectContaining({ kind: "path", tail: [100, 300], tip: [350, 250] })]);
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([expect.objectContaining(ARROW)]);
  });

  test("形を変えるときも、離した場所までを変えた形にする", async () => {
    await arrowed();

    screen.press(300, 300);
    screen.moveTo(320, 300);
    screen.release(350, 250);
    expect(drawn()).toEqual([expect.objectContaining({ kind: "path", tail: [100, 300], tip: [350, 250] })]);

    // 動いたという知らせがなくても、離れた所で離せば、そこまで変わる。
    screen.press(350, 250);
    screen.release(300, 300);
    expect(drawn()).toEqual([expect.objectContaining(ARROW)]);
  });

  test("矢印の根元をつかむと、根元だけが動く", async () => {
    await arrowed();

    screen.drag([102, 300], [152, 350]);

    expect(drawn()).toEqual([expect.objectContaining({ kind: "path", tail: [150, 350], tip: [300, 300] })]);
  });

  test("つまみから画面の 8px を超えた所は、図形ごと動かす", async () => {
    await arrowed();

    screen.moveTo(290, 300);
    await screen.settle(() => expect(screen.hints()).toContain("ドラッグ動かす"));
    expect(cursor()).toEqual(["move"]);
    screen.drag([290, 300], [290, 320]);

    expect(drawn()).toEqual([expect.objectContaining({ tail: [100, 320], tip: [300, 320] })]);
  });

  test("囲いの角をつかむと、向かいの角を残して大きさが変わる。カーソルは角の向きに合わせる", async () => {
    await boxed();

    screen.moveTo(300, 200);
    await screen.settle(() => expect(screen.hints()).toBe("↵コピーして閉じる⌘Z取り消すドラッグ大きさを変えるesc閉じる"));
    expect(cursor()).toEqual(["nwse-resize"]);
    screen.moveTo(300, 100);
    await screen.settle(() => expect(cursor()).toEqual(["nesw-resize"]));

    screen.drag([300, 200], [350, 260]);
    expect(drawn()).toEqual([{ ...RECT, w: 250, h: 160 }]);

    screen.drag([350, 100], [370, 80]);
    expect(drawn()).toEqual([{ ...RECT, y: 80, w: 270, h: 180 }]);

    screen.drag([100, 80], [60, 40]);
    expect(drawn()).toEqual([{ ...RECT, x: 60, y: 40, w: 310, h: 220 }]);
  });

  test("角を向かいの角の先まで引くと、裏返った囲いになる。カーソルも見た目の向きに合わせる", async () => {
    await boxed();

    screen.drag([300, 200], [50, 50]);

    // 右下の角だった所が、見た目では左上になる。
    expect(drawn()).toEqual([{ ...RECT, x: 50, y: 50, w: 50, h: 50 }]);
    screen.moveTo(50, 50);
    await screen.settle(() => expect(cursor()).toEqual(["nwse-resize"]));
    screen.moveTo(100, 50);
    await screen.settle(() => expect(cursor()).toEqual(["nesw-resize"]));
  });

  test("つまみは画像の外へは出ない", async () => {
    await arrowed();

    screen.drag([300, 300], [1200, -100]);

    expect(drawn()).toEqual([expect.objectContaining({ tail: [100, 300], tip: [800, 0] })]);
  });

  test("押しただけ・3px に満たない動き・押してすぐ離したほどの大きさになる変え方では、形を変えず、取り消しの履歴も変えない", async () => {
    await arrowed();
    screen.drag([400, 400], [500, 500]);
    letter("Z", { metaKey: true });
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, true]);

    screen.press(300, 300);
    screen.release(300, 300);
    screen.drag([300, 300], [302, 301]);
    // 先を根元に重ねる。
    screen.drag([300, 300], [101, 301]);
    await screen.idle();

    expect(drawn()).toEqual([expect.objectContaining(ARROW)]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([true, true]);
  });

  test("変えている途中の esc は、元の形に戻すだけで、閉じない", async () => {
    await boxed();
    screen.press(300, 200);
    screen.moveTo(400, 300);
    await screen.settle(() => expect(drawn()).toEqual([{ ...RECT, w: 300, h: 200 }]));

    screen.key("Escape");
    screen.release(400, 300);
    await screen.idle();

    expect(drawn()).toEqual([RECT]);
    expect(calls("EditorClose")).toEqual([]);
  });

  test("小さな囲いでは、つまみを狭めて、図形ごとつかめる所を残す", async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([100, 100], [112, 112]);
    const small = { ...RECT, w: 12, h: 12 };
    expect(drawn()).toEqual([small]);

    // 角から 4px（大きさの 3 分の 1）までが角。その先は図形ごと動かす。
    screen.drag([106, 100], [126, 100]);
    expect(drawn()).toEqual([{ ...small, x: 120 }]);
    screen.drag([131, 111], [141, 121]);
    expect(drawn()).toEqual([{ ...small, x: 120, w: 22, h: 22 }]);
  });

  test("形を変えた図形は、変えた形でコピーされる", async () => {
    await boxed();
    screen.drag([300, 200], [400, 300]);

    screen.key("Enter");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    expect(round(screen.output()!.drawn.slice(1))).toEqual([{ ...RECT, w: 300, h: 200 }]);
  });
});

describe("テキストを打ち直す", () => {
  const box = () => {
    const style = screen.input().style;
    const n = (name: string) => Math.round(parseFloat(style.getPropertyValue(name)) * 1000) / 1000;
    return { left: n("left"), top: n("top"), font: n("font-size") };
  };
  const LABEL = { kind: "text", text: "メモ", x: 200, y: 159.6, color: RED, outline: WHITE, size: 24 };
  // テキストを1つ置いて、道具を矢印に戻す。
  const labeled = async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.release(200, 150);
    screen.write("メモ");
    screen.key("Enter");
    await tool("A");
    expect(drawn()).toEqual([LABEL]);
  };

  test("置いたテキストをダブルクリックすると、入力欄に戻って打ち直せる。打ち直したことも取り消せる", async () => {
    await labeled();

    screen.moveTo(210, 150);
    await screen.settle(() => expect(screen.hints()).toBe("↵コピーして閉じる⌘Z取り消すドラッグ動かすダブルクリック打ち直すesc閉じる"));

    screen.dblclick(210, 150);

    await screen.settle(() => expect(screen.hints()).toBe(TYPING));
    expect(document.activeElement).toBe(screen.input());
    expect(screen.input().value).toBe("メモ");
    // 打ち直しやすいよう、全部を選んでおく。
    expect([screen.input().selectionStart, screen.input().selectionEnd]).toEqual([0, 2]);
    // 入力欄は、置いてあった所に、置いてあった色と大きさで出る。置いてあった文字は描かない。
    expect(box()).toEqual({ left: 25, top: round(((150 - 15.6) / 600) * 100), font: 24 });
    expect(screen.input().style.color).toBe(RED);
    expect(drawn()).toEqual([]);

    screen.write("ここを直す");
    screen.key("Enter");

    expect(drawn()).toEqual([{ ...LABEL, text: "ここを直す" }]);
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([LABEL]);
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([]);
  });

  test("テキストの道具のときも、押すだけでは打ち直さずに選ぶ。少しずれて押しても、引けば動かせ、ダブルクリックで打ち直す", async () => {
    await labeled();
    await tool("T");

    screen.press(210, 150);
    screen.release(210, 150);
    await screen.idle();
    expect(screen.hints()).not.toBe(TYPING);
    digit(4);
    expect(drawn()).toEqual([{ ...LABEL, color: BLUE }]);

    screen.press(210, 150);
    screen.moveTo(212, 151);
    screen.release(212, 151);
    await screen.idle();
    expect(screen.hints()).not.toBe(TYPING);

    screen.drag([210, 150], [310, 250]);
    await screen.idle();
    expect(screen.hints()).not.toBe(TYPING);
    expect(drawn()).toEqual([{ ...LABEL, color: BLUE, x: 300, y: 259.6 }]);

    screen.dblclick(310, 250);
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));
    expect(screen.input().value).toBe("メモ");
  });

  test("esc は打ち直すのをやめて、元の文字に戻す", async () => {
    await labeled();
    screen.dblclick(210, 150);
    screen.write("消えるはず");

    screen.key("Escape");

    expect(drawn()).toEqual([LABEL]);
    await screen.settle(() => expect(screen.hints()).toBe(ON_TEXT));
    expect(calls("EditorClose")).toEqual([]);
  });

  test("文字を全部消して確定すると、そのテキストを消す。取り消せば戻る", async () => {
    await labeled();
    screen.drag([100, 400], [300, 400]);
    screen.dblclick(210, 150);
    screen.write("");

    screen.key("Enter");

    expect(drawn()).toEqual([expect.objectContaining({ kind: "path" })]);
    letter("Z", { metaKey: true });
    // 描いた順（重なりの上下）も戻る。
    expect(drawn()).toEqual([LABEL, expect.objectContaining({ kind: "path" })]);
  });

  test("変えずに確定したら、取り消しの履歴を増やさない", async () => {
    await labeled();
    screen.dblclick(210, 150);

    screen.key("Enter");
    expect(drawn()).toEqual([LABEL]);

    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([]);
    expect(screen.canUndo()).toBe(false);
  });

  test("打ち直している途中で色や大きさを替えると、そのテキストの色と大きさが変わる", async () => {
    await labeled();
    screen.dblclick(210, 150);

    screen.click(screen.$("#color-4")!);
    screen.click(screen.$("#size-3")!);
    await screen.settle(() => expect(screen.input().style.color).toBe(BLUE));
    expect(box().font).toBe(36);
    screen.key("Enter");

    // 1行目の上端（134.4）はそのままで、文字が大きくなる。
    expect(drawn()).toEqual([{ ...LABEL, color: BLUE, size: 36, y: 172.2 }]);
  });

  test("縮めて出している画像でも、置いたときの大きさのまま打ち直せる", async () => {
    screen = await openEditor(backend);
    screen.display.zoom = 0.5;
    await tool("T");
    screen.press(100, 100);
    screen.write("メモ");
    screen.key("Enter");
    expect(drawn()).toEqual([expect.objectContaining({ text: "メモ", x: 200, size: 48 })]);

    screen.dblclick(105, 100);
    // 画面では 24px に見える。
    await screen.settle(() => expect(box().font).toBe(24));
    screen.write("メモ2");
    screen.key("Enter");

    expect(drawn()).toEqual([expect.objectContaining({ text: "メモ2", x: 200, size: 48 })]);
  });

  test("ほかの図形の上のダブルクリックや、送っている最中のダブルクリックでは、打ち直さない", async () => {
    await labeled();
    screen.drag([100, 400], [300, 400]);
    screen.dblclick(200, 400);
    await screen.idle();
    expect(screen.hints()).not.toBe(TYPING);

    const sending = deferred<Response>();
    backend.respond = () => sending.promise;
    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(1));
    screen.dblclick(210, 150);
    await screen.idle();
    expect(screen.hints()).not.toBe(TYPING);
  });
});

describe("選んで色や太さを替える", () => {
  const RECT = { kind: "rect", x: 100, y: 100, w: 200, h: 100, color: RED, width: 5 };
  const boxed = async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([100, 100], [300, 200]);
    expect(drawn()).toEqual([RECT]);
  };
  const click = (x: number, y: number) => {
    screen.press(x, y);
    screen.release(x, y);
  };

  test("置いた図形をクリックすると選ばれ、色のボタンでその図形の色が替わる。替えたことも取り消せる", async () => {
    await boxed();

    click(100, 150);
    screen.moveTo(500, 500);
    await screen.settle(() => expect(screen.hints()).toBe(SELECTED));

    await pick("#color-4");
    expect(drawn()).toEqual([{ ...RECT, color: BLUE }]);
    // 次に描くものの色も替わる。
    expect(screen.picked().color).toBe("青");
    // 選んだままなので、続けて替えられる。
    await pick("#color-2");
    expect(drawn()).toEqual([{ ...RECT, color: YELLOW }]);

    screen.key("Escape");
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([{ ...RECT, color: BLUE }]);
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([RECT]);
  });

  test("1〜6 のキーでも、選んだ図形の色が替わる。矢印も同じ", async () => {
    screen = await openEditor(backend);
    screen.drag([100, 300], [300, 300]);

    click(200, 300);
    digit(4);

    expect(drawn()).toEqual([expect.objectContaining({ kind: "path", color: BLUE })]);
  });

  test("太さのボタンで、選んだ矢印や囲いの太さ、テキストの大きさが替わる。画面で見える太さで決まる", async () => {
    screen = await openEditor(backend);
    screen.display.zoom = 0.5;
    await tool("R");
    screen.drag([100, 100], [200, 150]);
    const box = { kind: "rect", x: 200, y: 200, w: 200, h: 100, color: RED, width: 10 };
    expect(drawn()).toEqual([box]);

    click(100, 125);
    await pick("#size-3");
    expect(drawn()).toEqual([{ ...box, width: 16 }]);

    await tool("T");
    screen.press(300, 50);
    screen.release(300, 50);
    screen.write("メモ");
    screen.key("Enter");
    await tool("A");
    click(305, 50);
    await pick("#size-1");
    expect(drawn()[1]).toMatchObject({ kind: "text", text: "メモ", size: 32 });
  });

  test("同じ色を選び直しただけなら、取り消しの履歴を増やさない", async () => {
    await boxed();
    click(100, 150);

    digit(1);
    screen.key("Escape");
    letter("Z", { metaKey: true });

    expect(drawn()).toEqual([]);
  });

  test("⌫ と Delete で、選んだ図形を消す。取り消せば、元の重なりの順で戻る", async () => {
    await boxed();
    screen.drag([400, 400], [500, 500]);
    const second = { ...RECT, x: 400, y: 400, w: 100, h: 100 };

    click(100, 150);
    expect(screen.key("Backspace").defaultPrevented).toBe(true);
    expect(drawn()).toEqual([second]);
    // 消したら、選んでいるものはなくなる。⌫ はふたたび取り消しになる。
    await screen.settle(() => expect(screen.hints()).toBe(DRAWN));
    screen.key("Backspace");
    expect(drawn()).toEqual([RECT, second]);

    click(400, 450);
    screen.key("Delete");
    expect(drawn()).toEqual([RECT]);
  });

  test("esc は選ぶのをやめるだけで、閉じない。もう一度押すと閉じる", async () => {
    await boxed();
    click(100, 150);

    expect(screen.key("Escape").defaultPrevented).toBe(true);
    // マウスは図形の上に残っているので、動かせる案内は出たまま。
    await screen.settle(() => expect(screen.hints()).toBe(OVER));
    expect(calls("EditorClose")).toEqual([]);
    digit(4);
    expect(drawn()).toEqual([RECT]);

    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
  });

  test("図形のない所を押すと、選ぶのをやめて、そこから新しく描く", async () => {
    await boxed();
    click(100, 150);

    screen.drag([400, 400], [500, 450]);
    digit(4);

    expect(drawn()).toEqual([RECT, { ...RECT, x: 400, y: 400, w: 100, h: 50 }]);
    await screen.settle(() => expect(screen.picked().color).toBe("青"));
  });

  test("動かしたり形を変えたりした図形は、そのまま選ばれる", async () => {
    await boxed();

    screen.drag([300, 200], [350, 250]);
    digit(4);

    expect(drawn()).toEqual([{ ...RECT, w: 250, h: 150, color: BLUE }]);
  });

  test("描いたばかりの図形は選ばない。色を替えても、描いたものは変わらない", async () => {
    await boxed();

    digit(4);

    expect(drawn()).toEqual([RECT]);
    expect(screen.hints()).toBe(ON_CORNER);
  });

  test("取り消すと、選ぶのをやめる", async () => {
    await boxed();
    screen.drag([400, 400], [500, 500]);
    click(100, 150);

    letter("Z", { metaKey: true });
    digit(4);

    expect(drawn()).toEqual([RECT]);
  });

  test("テキストも選んで色を替えられる。テキストの道具でのクリックでも、打ち直さずに選ぶ", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.release(200, 150);
    screen.write("メモ");
    screen.key("Enter");
    await tool("A");

    click(210, 150);
    digit(4);
    expect(drawn()).toEqual([expect.objectContaining({ kind: "text", text: "メモ", color: BLUE })]);

    await tool("T");
    click(210, 150);
    await screen.idle();
    expect(screen.hints()).not.toBe(TYPING);
    digit(1);
    expect(drawn()).toEqual([expect.objectContaining({ kind: "text", text: "メモ", color: RED })]);
  });

  test("選んだ図形は、選んだ印なしでコピーされる", async () => {
    await boxed();
    click(100, 150);
    digit(4);

    screen.key("Enter");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    expect(round(screen.output()!.drawn.slice(1))).toEqual([{ ...RECT, color: BLUE }]);
  });
});

describe("文字の大きさを ⌘+ / ⌘− で変える", () => {
  const LABEL = { kind: "text", text: "メモ", x: 200, y: 159.6, color: RED, outline: WHITE, size: 24 };
  const grow = (key = "=") => screen.key(key, { metaKey: true, code: key === ";" ? "Semicolon" : "Equal" });
  const shrink = () => screen.key("-", { metaKey: true, code: "Minus" });
  const sized = (size: number) => ({ ...LABEL, size, y: Math.round((134.4 + size * 1.05) * 1000) / 1000 });
  const labeled = async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.release(200, 150);
    screen.write("メモ");
    screen.key("Enter");
    await tool("A");
    expect(drawn()).toEqual([LABEL]);
  };

  test("打っている途中に押すと、打っている文字が1段ずつ大きく・小さくなる", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.release(200, 150);
    screen.write("メモ");

    expect(grow().defaultPrevented).toBe(true);
    grow("+");
    expect(shrink().defaultPrevented).toBe(true);
    await screen.settle(() => expect(parseFloat(screen.input().style.fontSize)).toBe(28));
    expect(screen.input().value).toBe("メモ");
    screen.key("Enter");

    // 帯のボタンと同じく、押した場所（y 150）が1行目の縦の中央のままで、文字が大きくなる。
    expect(drawn()).toEqual([{ ...LABEL, size: 28, y: round(150 - (28 * 1.3) / 2 + 28 * 1.05) }]);
  });

  test("選んだテキストに効き、取り消せる。JIS の ⌘; でも大きくなる", async () => {
    await labeled();
    screen.press(210, 150);
    screen.release(210, 150);
    // テキストを選んでいるときは、色の代わりに大きさの案内を出す。
    await screen.settle(() => expect(screen.hints()).toBe("↵コピーして閉じる⌘+ ⌘−大きさ⌫消すダブルクリック打ち直すesc選ぶのをやめる"));

    grow(";");
    expect(drawn()).toEqual([sized(28)]);
    shrink();
    shrink();
    expect(drawn()).toEqual([sized(20)]);

    // 1段ごとに取り消せる。
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([LABEL]);
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([sized(28)]);
    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([LABEL]);
  });

  test("いちばん大きい・小さい段より先へは変えず、取り消しの履歴も増やさない", async () => {
    await labeled();
    screen.press(210, 150);
    screen.release(210, 150);

    for (let i = 0; i < 20; i++) shrink();
    expect(drawn()).toEqual([sized(12)]);
    for (let i = 0; i < 20; i++) grow();
    expect(drawn()).toEqual([sized(96)]);

    letter("Z", { metaKey: true });
    expect(drawn()).toEqual([sized(72)]);
  });

  test("矢印や囲いを選んでいるとき、何も選んでいないときは、何も変えない", async () => {
    await labeled();
    screen.drag([100, 400], [300, 400]);
    const before = drawn();

    expect(grow().defaultPrevented).toBe(true);
    screen.press(200, 400);
    screen.release(200, 400);
    await screen.settle(() => expect(screen.hints()).not.toContain("大きさ"));
    grow();
    shrink();

    expect(drawn()).toEqual(before);
  });
});

describe("取り消す・やり直す", () => {
  const three = async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([10, 10], [110, 60]);
    screen.drag([20, 20], [120, 70]);
    screen.drag([30, 30], [130, 80]);
    expect(drawn().map((d) => (d.kind === "rect" ? d.x : d))).toEqual([10, 20, 30]);
  };
  const xs = () => drawn().map((d) => (d.kind === "rect" ? d.x : d));
  const can = () => [screen.canUndo(), screen.canRedo()];

  test("⌘Z で新しいものから取り消し、⇧⌘Z で取り消した順の逆にやり直す", async () => {
    await three();
    expect(can()).toEqual([true, false]);

    expect(letter("Z", { metaKey: true }).defaultPrevented).toBe(true);
    expect(xs()).toEqual([10, 20]);
    letter("Z", { metaKey: true });
    expect(xs()).toEqual([10]);
    expect(can()).toEqual([true, true]);

    expect(letter("Z", { metaKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(xs()).toEqual([10, 20]);
    letter("Z", { metaKey: true, shiftKey: true });
    expect(xs()).toEqual([10, 20, 30]);
    expect(can()).toEqual([true, false]);

    // やり直すものがなければ、何も変えない。
    letter("Z", { metaKey: true, shiftKey: true });
    expect(xs()).toEqual([10, 20, 30]);
  });

  test("帯のボタンでも取り消し・やり直しができ、できないときは押せなくなる", async () => {
    await three();

    for (const left of [[10, 20], [10], []]) {
      screen.click(screen.$("#undo")!);
      expect(xs()).toEqual(left);
    }
    expect(can()).toEqual([false, true]);
    await screen.settle(() => expect(screen.hints()).toBe(PLAIN));

    screen.click(screen.$("#redo")!);
    expect(xs()).toEqual([10]);
    expect(can()).toEqual([true, true]);
    await screen.settle(() => expect(screen.hints()).toBe(DRAWN));
  });

  test("⌫ と Delete でも取り消す", async () => {
    await three();

    expect(screen.key("Backspace").defaultPrevented).toBe(true);
    expect(xs()).toEqual([10, 20]);
    expect(screen.key("Delete").defaultPrevented).toBe(true);
    expect(xs()).toEqual([10]);
    expect(can()).toEqual([true, true]);
  });

  test("取り消したあとに描くと、やり直せなくなる", async () => {
    await three();
    letter("Z", { metaKey: true });
    letter("Z", { metaKey: true });
    expect(can()).toEqual([true, true]);

    screen.drag([40, 40], [140, 90]);

    expect(xs()).toEqual([10, 40]);
    expect(can()).toEqual([true, false]);
    letter("Z", { metaKey: true, shiftKey: true });
    expect(xs()).toEqual([10, 40]);
  });

  test("⌃Z や ⌥⌘Z、修飾キーつきの ⌫ では取り消さない", async () => {
    await three();

    const events = [
      letter("Z", { ctrlKey: true }),
      letter("Z", { metaKey: true, ctrlKey: true }),
      letter("Z", { metaKey: true, altKey: true }),
      letter("Z"),
      screen.key("Backspace", { metaKey: true }),
      screen.key("Delete", { altKey: true }),
    ];

    expect(events.map((e) => e.defaultPrevented)).toEqual(events.map(() => false));
    expect(xs()).toEqual([10, 20, 30]);
  });
});

describe("コピー", () => {
  const annotate = async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([100, 80], [300, 200]);
    await tool("T");
    screen.press(200, 150);
    screen.write("メモ");
    screen.key("Enter");
    expect(drawn()).toHaveLength(2);
  };

  const triggers: Record<string, () => Event | void> = {
    "↵": () => screen.key("Enter"),
    "⌘C": () => letter("C", { metaKey: true }),
    "メニューの「コピー」": menuCopy,
    "コピーのボタン": () => screen.click(screen.$("#copy")!),
    esc: () => screen.key("Escape"),
  };

  test.each(Object.keys(triggers))("%s で、注釈を焼き込んだ元の大きさの画像を送り、送り終えてから閉じる", async (name) => {
    const order: string[] = [];
    backend.respond = () => (order.push("copy"), ok());
    backend.handlers.EditorClose = () => void order.push("close");
    await annotate();
    const shown = screen.image();
    const onScreen = drawn();

    const event = triggers[name]();

    if (event) expect(event.defaultPrevented).toBe(true);
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    expect(order).toEqual(["copy", "close"]);
    expect(backend.posts).toEqual([{ url: "/plugin/screenshot/copy", method: "POST", body: expect.any(Blob) }]);
    expect((backend.posts[0].body as Blob).type).toBe("image/png");

    // 送る画像は、元の画像を全面に置いた上に、画面と同じ注釈を同じ順で描いたもの。
    const out = screen.output()!;
    expect([out.width, out.height]).toEqual([800, 600]);
    const [base, ...marks] = out.drawn;
    expect(base).toEqual({ kind: "image", source: shown, at: [0, 0, 800, 600] });
    expect(round(marks)).toEqual(onScreen);

    expect(src()).toBeNull();
    expect(size()).toEqual([1, 1]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([false, false]);
    expect(screen.hints()).toBe(PLAIN);
  });

  test("縮めて出していても、送る画像は元のピクセルの大きさ", async () => {
    screen = await openEditor(backend, { ...SHOT, width: 3000, height: 2000 });
    screen.display.zoom = 0.2;
    await tool("R");
    screen.drag([10, 10], [110, 60]);

    screen.key("Enter");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    const out = screen.output()!;
    expect([out.width, out.height]).toEqual([3000, 2000]);
    expect(round(out.drawn.slice(1))).toEqual([{ kind: "rect", x: 50, y: 50, w: 500, h: 250, color: RED, width: 25 }]);
  });

  test("注釈がなくてもコピーできる", async () => {
    screen = await openEditor(backend);

    screen.key("Enter");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    expect(backend.posts).toHaveLength(1);
    expect(screen.output()!.drawn).toHaveLength(1);
  });

  test("押しっぱなしの ↵ と、⇧ などの修飾キーつきの ↵・C ではコピーしない", async () => {
    await annotate();

    const repeated = screen.key("Enter", { repeat: true });
    const events = [
      screen.key("Enter", { shiftKey: true }),
      screen.key("Enter", { metaKey: true }),
      screen.key("Enter", { shiftKey: false, ctrlKey: true }),
      screen.key("Enter", { altKey: true }),
      letter("C"),
      letter("C", { ctrlKey: true }),
      letter("C", { metaKey: true, altKey: true }),
      letter("C", { metaKey: true, ctrlKey: true }),
    ];
    await screen.idle();

    expect(repeated.defaultPrevented).toBe(true);
    expect(events.map((e) => e.defaultPrevented)).toEqual(events.map(() => false));
    expect(backend.posts).toEqual([]);
    expect(calls("EditorClose")).toEqual([]);
    expect(src()).toBe(SHOT.url);
  });

  test("打っている途中でコピーのボタンを押すと、打った文字も入れて送る", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("打ちかけ");

    screen.click(screen.$("#copy")!);
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    expect(round(screen.output()!.drawn.slice(1))).toEqual([
      { kind: "text", text: "打ちかけ", x: 200, y: 159.6, color: RED, outline: WHITE, size: 24 },
    ]);
  });

  test("コピーできなかったら、理由を出して開いたままにする。理由は 4 秒で消え、もう一度コピーできる", async () => {
    await annotate();
    vi.useFakeTimers();
    backend.respond = () => new Response("コピーできません。\n", { status: 500 });

    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("コピーできません。"));
    await screen.idle();
    expect(calls("EditorClose")).toEqual([]);
    expect(src()).toBe(SHOT.url);
    expect(drawn()).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(3800);
    expect(screen.hints()).toBe("コピーできません。");
    await vi.advanceTimersByTimeAsync(300);
    expect(screen.hints()).toBe(ON_TEXT);

    backend.respond = ok;
    screen.key("Enter");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    expect(backend.posts).toHaveLength(2);
  });

  test("理由が出ているあいだにもう一度失敗したら、そこから 4 秒出す", async () => {
    screen = await openEditor(backend);
    vi.useFakeTimers();
    backend.respond = () => new Response("一度目", { status: 500 });
    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("一度目"));

    await vi.advanceTimersByTimeAsync(3000);
    backend.respond = () => new Response("二度目", { status: 500 });
    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("二度目"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(screen.hints()).toBe("二度目");
    await vi.advanceTimersByTimeAsync(1500);

    expect(screen.hints()).toBe(PLAIN);
  });

  test("理由の文がない失敗、送れなかった失敗、画像を作れなかった失敗も、文にして出す", async () => {
    screen = await openEditor(backend);

    backend.respond = () => new Response(" \n", { status: 500 });
    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("コピーできませんでした。"));

    backend.respond = () => {
      throw new Error("つながりません");
    };
    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("つながりません"));

    const posted = backend.posts.length;
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(null));
    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("画像を作れませんでした。"));

    expect(backend.posts).toHaveLength(posted);
    expect(calls("EditorClose")).toEqual([]);
  });

  test("送っている最中は、もう一度コピーしようとしても送らず、描くこともできない", async () => {
    const sending = deferred<Response>();
    backend.respond = () => sending.promise;
    await annotate();

    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(1));
    screen.key("Enter");
    letter("C", { metaKey: true });
    menuCopy();
    screen.click(screen.$("#copy")!);
    await tool("R");
    screen.drag([400, 400], [500, 500]);
    await tool("T");
    screen.press(500, 500);
    await screen.idle();

    expect(backend.posts).toHaveLength(1);
    expect(drawn()).toHaveLength(2);
    expect(screen.hints()).toBe(DRAWN);

    // 失敗して戻ってきたら、また描ける。
    sending.resolve(new Response("だめ", { status: 500 }));
    await screen.settle(() => expect(screen.hints()).toBe("だめ"));
    await tool("R");
    screen.drag([400, 400], [500, 500]);
    expect(drawn()).toHaveLength(3);
    expect(calls("EditorClose")).toEqual([]);
  });

  test("コピーの失敗の理由が出ていても、次の画像が届いたら消す", async () => {
    screen = await openEditor(backend);
    backend.respond = () => new Response("だめ", { status: 500 });
    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("だめ"));

    screen.shot(NEXT);

    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    expect(screen.hints()).toBe(PLAIN);
  });

  test("送っている最中に閉じたら、送るのをやめる。そのあとの画像は、ふつうにコピーできる", async () => {
    const sending = deferred<Response>();
    backend.respond = () => sending.promise;
    await annotate();
    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(1));

    backend.emit("editor-close", undefined);

    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    expect(backend.aborted).toEqual([backend.posts[0]]);

    backend.respond = ok;
    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    screen.key("Enter");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1], [2]]));
    expect(backend.posts).toHaveLength(2);
    expect(backend.aborted).toHaveLength(1);
  });

  test("送っている最中の esc では、送るのをやめず、送り終えてから閉じる", async () => {
    const sending = deferred<Response>();
    backend.respond = () => sending.promise;
    await annotate();

    screen.key("Escape");
    screen.key("Escape", { repeat: true });
    await screen.settle(() => expect(backend.posts).toHaveLength(1));
    expect(screen.key("Escape").defaultPrevented).toBe(true);
    await screen.idle();
    expect(backend.posts).toHaveLength(1);
    expect(backend.aborted).toEqual([]);
    expect(calls("EditorClose")).toEqual([]);

    sending.resolve(ok());
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    expect(backend.aborted).toEqual([]);
  });

  // このウィンドウには閉じるボタンがないので、コピーが失敗し続けても esc で出られるようにする。
  test("コピーできなかった理由が出ているあいだの esc は、コピーせずに閉じる", async () => {
    await annotate();
    backend.respond = () => new Response("だめ", { status: 500 });
    screen.key("Escape");
    await screen.settle(() => expect(screen.hints()).toBe("だめ"));
    expect(calls("EditorClose")).toEqual([]);
    expect(drawn()).toHaveLength(2);

    screen.key("Escape");

    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    expect(backend.posts).toHaveLength(1);
  });

  test("送る画像を作っている最中に閉じたら、送らない", async () => {
    let finish = () => {};
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => {
      finish = () => done(new Blob(["png"], { type: "image/png" }));
    });
    await annotate();
    screen.key("Enter");

    backend.emit("editor-close", undefined);
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    finish();
    await screen.idle();

    expect(backend.posts).toEqual([]);
    expect(screen.hints()).toBe(PLAIN);
    expect(calls("EditorClose")).toEqual([[1]]);
  });

  test("閉じたあとに送信の失敗が返ってきても、理由を出さない。次の画像にも出ない", async () => {
    const sending = deferred<Response>();
    backend.respond = () => sending.promise;
    await annotate();
    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(1));
    backend.emit("editor-close", undefined);
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    sending.resolve(new Response("だめ", { status: 500 }));
    await screen.idle();
    expect(screen.hints()).toBe(PLAIN);

    backend.respond = ok;
    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    expect(screen.hints()).toBe(PLAIN);
    expect(calls("EditorClose")).toEqual([[1]]);
  });

  test("次の画像が届いても、前の画像の送信はやめない。その結果は、失敗でも、いまの画像には出さない", async () => {
    const sending = deferred<Response>();
    backend.respond = () => sending.promise;
    await annotate();
    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(1));

    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    expect(backend.aborted).toEqual([]);
    sending.resolve(new Response("だめ", { status: 500 }));
    await screen.idle();

    expect(screen.hints()).toBe(PLAIN);
    expect(src()).toBe(NEXT.url);
    expect(calls("EditorClose")).toEqual([]);
  });

  test("前の画像の送信が終わっても、いまの画像を送っている最中は、重ねて送らない", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    backend.respond = () => (backend.posts.length === 1 ? first.promise : second.promise);
    await annotate();
    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(1));
    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(2));

    first.resolve(ok());
    await screen.idle();
    screen.key("Enter");
    await screen.idle();

    expect(backend.posts).toHaveLength(2);
    expect(calls("EditorClose")).toEqual([]);

    second.resolve(ok());
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[2]]));
  });

  test("送っている最中に次の画像が届いたら、送り終えても閉じない", async () => {
    const sending = deferred<Response>();
    backend.respond = () => sending.promise;
    await annotate();

    screen.key("Enter");
    await screen.settle(() => expect(backend.posts).toHaveLength(1));
    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    // 新しい画像には、前の送信を待たずに描ける。
    await tool("R");
    screen.drag([10, 10], [110, 60]);
    expect(drawn()).toHaveLength(1);
    sending.resolve(ok());
    await screen.idle();

    expect(calls("EditorClose")).toEqual([]);
    expect(src()).toBe(NEXT.url);
    expect(size()).toEqual([300, 200]);
    expect(drawn()).toHaveLength(1);
  });
});

describe("閉じる", () => {
  const closers: Record<string, () => unknown> = {
    esc: () => expect(screen.key("Escape").defaultPrevented).toBe(true),
    "Go からの「閉じる」（ウィンドウの閉じるボタン）": () => backend.emit("editor-close", undefined),
  };

  test("Go からの「閉じる」で、コピーせず、画面を空にしてから、開いたときの番号で EditorClose を呼ぶ", async () => {
    const seen: unknown[] = [];
    backend.handlers.EditorClose = (token) => {
      seen.push({ token, src: src(), size: size(), drawn: drawn(), undo: screen.canUndo() });
    };
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([10, 10], [110, 60]);
    await tool("T");
    screen.press(200, 150);
    screen.write("打ちかけ");
    screen.key("Escape");
    await screen.settle(() => expect(screen.hints()).toBe(DRAWN));

    backend.emit("editor-close", undefined);

    // 空にした画面が描かれるのを待つので、その場では呼ばない。
    expect(calls("EditorClose")).toEqual([]);
    await screen.settle(() => expect(seen).toEqual([{ token: 1, src: null, size: [1, 1], drawn: [], undo: false }]));
    expect(screen.hints()).toBe(PLAIN);
    expect(screen.$("#frame")!.style.getPropertyValue("aspect-ratio")).toBe("");
    expect(hidden("#frame")).toBe(true);
    expect(backend.posts).toEqual([]);
  });

  // Go は、画面から描き終えたという知らせがなくても、少し待つとウィンドウを出す。
  // 画面が画像を受け取りそこねていても、そのウィンドウを閉じられるようにする。
  test.each(Object.keys(closers))("画像を受け取れていない画面でも、%s で、Go がいま出している画像を閉じてもらう", async (name) => {
    screen = await openEditor(backend, null);
    backend.forget();
    backend.handlers.EditorShot = () => ({ ...SHOT, token: 5 });

    closers[name]();

    await screen.settle(() => expect(calls("EditorClose")).toEqual([[5]]));
    expect(calls("EditorShot")).toEqual([[]]);
    expect(calls("EditorReady")).toEqual([]);
    expect(src()).toBeNull();
  });

  test("画像を受け取れていない画面で esc を続けて押しても、EditorClose は 1 回だけ", async () => {
    screen = await openEditor(backend, null);
    backend.handlers.EditorShot = () => ({ ...SHOT, token: 5 });

    screen.key("Escape");
    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[5]]));
    screen.key("Escape");
    await screen.idle();

    expect(calls("EditorClose")).toEqual([[5]]);
  });

  test("画像を受け取れていなくて、Go も何も出していなければ、esc では何もしない", async () => {
    screen = await openEditor(backend, null);

    expect(screen.key("Escape").defaultPrevented).toBe(true);
    const others = [screen.key("Escape", { metaKey: true }), screen.key("Escape", { ctrlKey: true }), screen.key("Escape", { altKey: true })];
    await screen.idle();

    expect(others.map((e) => e.defaultPrevented)).toEqual([false, false, false]);
    expect(calls("EditorShot")).toEqual([[], []]);
    expect(calls("EditorClose")).toEqual([]);
  });

  test("Go にいま出している画像を聞いているあいだに画像が届いたら、その画像は閉じない", async () => {
    screen = await openEditor(backend, null);
    const asking = deferred<EditorShot | null>();
    backend.handlers.EditorShot = () => asking.promise;

    screen.key("Escape");
    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[2]]));
    asking.resolve(NEXT);
    await screen.idle();

    expect(calls("EditorClose")).toEqual([]);
    expect(src()).toBe(NEXT.url);
  });

  test("Go にいま出している画像を聞けなかったら、何もしない", async () => {
    const errors = quiet();
    screen = await openEditor(backend, null);
    backend.handlers.EditorShot = () => {
      throw new Error("壊れた");
    };

    screen.key("Escape");
    await screen.idle();

    expect(calls("EditorClose")).toEqual([]);
    expect(errors).toHaveBeenCalled();
  });

  test("閉じている途中にもう一度 esc を押しても、EditorClose は 1 回だけ", async () => {
    screen = await openEditor(backend);

    backend.emit("editor-close", undefined);
    screen.key("Escape");
    backend.emit("editor-close", undefined);

    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    await screen.idle();
    expect(calls("EditorClose")).toEqual([[1]]);
  });

  test("文字を打っている途中に Go から「閉じる」が届いたら、打ちかけを捨てて閉じる", async () => {
    screen = await openEditor(backend);
    await tool("T");
    screen.press(200, 150);
    screen.write("打ちかけ");
    await screen.settle(() => expect(screen.hints()).toBe(TYPING));

    backend.emit("editor-close", undefined);

    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    expect(screen.hints()).toBe(PLAIN);
    expect(backend.posts).toEqual([]);
  });

  test("閉じたあとは、キーも Go からの「閉じる」も効かない。EditorClose は 1 回だけ", async () => {
    // 閉じたあとの esc と「閉じる」は Go にいま出している画像を聞くが、Go はもう何も出していない。
    screen = await openEditor(backend);
    backend.emit("editor-close", undefined);
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    const events = [screen.key("Enter"), letter("C", { metaKey: true }), menuCopy()];
    screen.key("Escape");
    backend.emit("editor-close", undefined);
    screen.drag([10, 10], [200, 200]);
    await screen.idle();

    expect(events.map((e) => e.defaultPrevented)).toEqual([false, false, false]);
    expect(calls("EditorClose")).toEqual([[1]]);
    expect(backend.posts).toEqual([]);
    expect(screen.canUndo()).toBe(false);
  });

  test("閉じたあとに画像の読み込みが終わっても、EditorReady は呼ばない", async () => {
    const loading = deferred<void>();
    vi.spyOn(HTMLImageElement.prototype, "decode").mockReturnValue(loading.promise);
    backend.handlers.EditorShot = () => SHOT;
    screen = await openEditor(backend, null);
    await screen.settle(() => expect(src()).toBe(SHOT.url));

    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    loading.resolve();
    await screen.idle();

    expect(calls("EditorReady")).toEqual([]);
  });

  test("コピーの失敗の理由が出ていても、閉じると消える", async () => {
    screen = await openEditor(backend);
    backend.respond = () => new Response("だめ", { status: 500 });
    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("だめ"));

    screen.key("Escape");

    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));
    expect(screen.hints()).toBe(PLAIN);
  });

  test("EditorClose が失敗しても、次の画像は開ける", async () => {
    const errors = quiet();
    backend.handlers.EditorClose = () => {
      throw new Error("壊れた");
    };
    screen = await openEditor(backend);
    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    screen.shot(NEXT);

    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    expect(src()).toBe(NEXT.url);
    expect(errors).toHaveBeenCalled();
  });

  test("閉じてから次の画像を開くと、前の注釈は残っていない", async () => {
    screen = await openEditor(backend);
    await tool("R");
    screen.drag([10, 10], [110, 60]);
    screen.key("Escape");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1]]));

    screen.shot(NEXT);
    await screen.settle(() => expect(calls("EditorReady")).toEqual([[1], [2]]));
    expect(drawn()).toEqual([]);
    expect([screen.canUndo(), screen.canRedo()]).toEqual([false, false]);

    screen.key("Enter");
    await screen.settle(() => expect(calls("EditorClose")).toEqual([[1], [2]]));
    const out = screen.output()!;
    expect([out.width, out.height]).toEqual([300, 200]);
    expect(out.drawn).toHaveLength(1);
  });
});
