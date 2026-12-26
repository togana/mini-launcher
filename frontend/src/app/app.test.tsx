import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Item, PreviewContent } from "../api/wails";
import { CLIPBOARD, LAUNCHER, deferred, item, quiet } from "../test/backend";
import { openScreen, type Screen } from "../test/screen";
import { backend } from "../test/setup";

let screen: Screen;
afterEach(() => screen?.dispose());

const three = () => [item("a"), item("b"), item("c")];
const entry = (id: string, extra: Partial<Item> = {}) => item(id, { plugin: "clipboard", ...extra });

describe("検索", () => {
  test("開くと最初のビューが出て、打った文字で検索する", async () => {
    backend.handlers.Search = (_view, query) => (query === "1+1" ? [item("2", { action: "結果をコピー" })] : []);
    screen = await openScreen(backend);

    expect(screen.mode()).toBe("launcher");
    expect(screen.input().placeholder).toBe("計算式、アプリ名を入力");
    expect(document.activeElement).toBe(screen.input());

    screen.type("1+1");
    await screen.settle(() => expect(screen.titles()).toEqual(["2"]));
    expect(screen.selected()).toBe(0);
    expect(backend.argsOf("Search").at(-1)).toEqual(["launcher", "1+1"]);
  });

  test("あとから届いた古い検索の返事は出さない", async () => {
    const slow = deferred<Item[]>();
    backend.handlers.Search = (_view, query) => (query === "a" ? slow.promise : query === "ab" ? [item("AB")] : []);
    screen = await openScreen(backend);

    screen.type("a");
    screen.type("ab");
    await screen.settle(() => expect(screen.titles()).toEqual(["AB"]));
    slow.resolve([item("A")]);
    await screen.idle();

    expect(screen.titles()).toEqual(["AB"]);
  });

  test("一致しないときは、打った文字を前後の空白なしで伝える", async () => {
    screen = await openScreen(backend);

    screen.type("  zzz ");
    await screen.settle(() => expect(screen.text("#empty")).toBe("「zzz」に一致するものはありません"));
    expect(backend.argsOf("Search").at(-1)).toEqual(["launcher", "  zzz "]);
  });

  test("何も打っていないときは、ビューごとの案内を出す。案内のないビューは何も出さない", async () => {
    screen = await openScreen(backend, "clipboard");
    expect(screen.text("#empty")).toBe("まだ履歴がありません");

    screen.key("Tab");
    await screen.settle(() => expect(screen.mode()).toBe("launcher"));
    await screen.idle();
    expect(screen.$("#empty")).toBeNull();
  });

  test("検索が失敗したら、一致なしとは別の文言で理由を出す", async () => {
    const errors = quiet();
    backend.handlers.Search = (_view, query) => {
      if (query) throw new Error("壊れた");
      return three();
    };
    screen = await openScreen(backend);

    screen.type("x");
    await screen.settle(() => expect(screen.text("#empty")).toBe("検索できませんでした（壊れた）"));
    expect(screen.rows()).toHaveLength(0);
    expect(errors).toHaveBeenCalled();
  });

  test("文字を打っていないときの検索が失敗しても、「まだありません」とは出さない", async () => {
    quiet();
    let broken = false;
    backend.handlers.Search = () => {
      if (broken) throw new Error("読めません");
      return [];
    };
    screen = await openScreen(backend, "clipboard");
    expect(screen.text("#empty")).toBe("まだ履歴がありません");

    broken = true;
    backend.emit("changed", "clipboard");
    await screen.settle(() => expect(screen.text("#empty")).toBe("検索できませんでした（読めません）"));
  });

  test("失敗のあとの検索が通れば、結果を出す", async () => {
    quiet();
    backend.handlers.Search = (_view, query) => {
      if (query === "x") throw new Error("壊れた");
      return three();
    };
    screen = await openScreen(backend);
    screen.type("x");
    await screen.settle(() => expect(screen.text("#empty")).toBe("検索できませんでした（壊れた）"));

    screen.type("xy");
    await screen.settle(() => expect(screen.titles()).toEqual(["a", "b", "c"]));
    expect(screen.$("#empty")).toBeNull();
  });

  test("行には、アイコン・サムネイル・記号のどれかと、題・副題・検索した時点からの経過を出す", async () => {
    const copied = new Date(Date.now() - 5 * 60_000 - 1000).toISOString();
    backend.handlers.Search = () => [
      item("app", { title: "Notes", subtitle: "Notes.app", icon: "/plugin/apps/icon?path=x" }),
      item("image", { title: "画像 10 × 10", thumb: "/plugin/clipboard/thumb/1", time: copied }),
      item("calc", { title: "2", glyph: "M9 9" }),
    ];
    screen = await openScreen(backend);
    const [app, image, calc] = screen.rows();

    expect(app.querySelector("img")!.getAttribute("src")).toBe("/plugin/apps/icon?path=x");
    expect(app.textContent).toBe("NotesNotes.app");
    expect(image.querySelector("img")!.getAttribute("src")).toBe("/plugin/clipboard/thumb/1");
    expect(image.querySelector("time")!.textContent).toBe("5分前");
    expect(calc.querySelector("img")).toBeNull();
    expect(calc.querySelector("path")!.getAttribute("d")).toBe("M9 9");
  });
});

describe("行の選択", () => {
  test("↓ ↑ と ⌃N ⌃P で動き、端では止まる", async () => {
    backend.handlers.Search = three;
    screen = await openScreen(backend);

    expect(screen.key("ArrowDown").defaultPrevented).toBe(true);
    expect(screen.selected()).toBe(1);
    screen.key("n", { ctrlKey: true });
    screen.key("N", { ctrlKey: true });
    expect(screen.selected()).toBe(2);
    screen.key("p", { ctrlKey: true });
    expect(screen.selected()).toBe(1);
    screen.key("ArrowUp");
    screen.key("ArrowUp");
    expect(screen.selected()).toBe(0);
    expect(screen.input().getAttribute("aria-activedescendant")).toBe("row-0");
  });

  test("文字のキーは検索欄に任せる", async () => {
    backend.handlers.Search = three;
    screen = await openScreen(backend);

    expect(screen.key("n").defaultPrevented).toBe(false);
    expect(screen.key("x", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(screen.selected()).toBe(0);
    expect(backend.argsOf("Remove")).toEqual([]);
  });

  test("日本語入力の変換中は、Enter も矢印も効かない", async () => {
    backend.handlers.Search = three;
    screen = await openScreen(backend);

    screen.key("ArrowDown", { isComposing: true });
    const enter = screen.key("Enter", { keyCode: 229 });
    await screen.idle();

    expect(screen.selected()).toBe(0);
    expect(enter.defaultPrevented).toBe(false);
    expect(backend.argsOf("Run")).toEqual([]);
  });

  test("マウスは、開いた直後の1回を除いて、動いた先の行を選ぶ", async () => {
    backend.handlers.Search = three;
    screen = await openScreen(backend);
    const rows = screen.rows();

    screen.move(rows[1], 10, 10);
    expect(screen.selected()).toBe(0);
    screen.move(rows[1], 10, 10);
    expect(screen.selected()).toBe(0);
    screen.move(rows[2], 10, 40);
    expect(screen.selected()).toBe(2);
  });

  test("検索欄の外でキーを打っても、検索欄に入力が戻る。⌘ を押している間は戻さない", async () => {
    screen = await openScreen(backend);

    screen.input().blur();
    screen.key("c", { metaKey: true });
    expect(document.activeElement).not.toBe(screen.input());
    screen.key("a");
    expect(document.activeElement).toBe(screen.input());
  });

  test("行をマウスで押しても、検索欄から入力は外れない", async () => {
    backend.handlers.Search = three;
    screen = await openScreen(backend);
    const down = (el: Element) => {
      const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(down(screen.rows()[1])).toBe(true);
    expect(down(screen.input())).toBe(false);
  });
});

describe("実行", () => {
  test("↵ で選んでいる行を実行し、画面を空にしてから隠す", async () => {
    backend.handlers.Search = () => [item("a"), item("b", { data: "payload" })];
    screen = await openScreen(backend);
    screen.type("q");
    await screen.settle(() => expect(screen.rows()).toHaveLength(2));

    screen.key("ArrowDown");
    expect(screen.key("Enter").defaultPrevented).toBe(true);
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));

    expect(backend.argsOf("Run")).toEqual([["calc", "b", "payload"]]);
    expect(screen.input().value).toBe("");
    expect(screen.rows()).toHaveLength(0);
  });

  test("データのない行は、空の文字を添えて実行する", async () => {
    backend.handlers.Search = () => [item("a")];
    screen = await openScreen(backend);

    screen.key("Enter");
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
    expect(backend.argsOf("Run")).toEqual([["calc", "a", ""]]);
  });

  test("↵ は、進行中の検索の結果を待ってから実行する", async () => {
    const slow = deferred<Item[]>();
    backend.handlers.Search = (_view, query) => (query === "x" ? slow.promise : [item("old")]);
    screen = await openScreen(backend);

    screen.type("x");
    screen.key("Enter");
    await screen.idle();
    expect(backend.argsOf("Run")).toEqual([]);

    slow.resolve([item("new")]);
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
    expect(backend.argsOf("Run")).toEqual([["calc", "new", ""]]);
  });

  test("行をクリックすると、その行を実行する", async () => {
    backend.handlers.Search = three;
    screen = await openScreen(backend);

    screen.click(screen.rows()[2]);
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
    expect(backend.argsOf("Run")).toEqual([["calc", "c", ""]]);
  });

  test("行がないときの ↵ は何もしない", async () => {
    screen = await openScreen(backend);

    screen.key("Enter");
    await screen.idle();

    expect(backend.argsOf("Run")).toEqual([]);
    expect(backend.argsOf("Hide")).toEqual([]);
  });

  test("失敗したら隠さず、打った文字と選んでいた行を戻して、理由を出す。行を動かすと理由は消える", async () => {
    backend.handlers.Search = three;
    backend.handlers.Run = () => {
      throw new Error("開けませんでした");
    };
    screen = await openScreen(backend);
    screen.type("q");
    await screen.settle(() => expect(screen.rows()).toHaveLength(3));
    screen.key("ArrowDown");

    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("開けませんでした"));

    expect(screen.input().value).toBe("q");
    expect(screen.titles()).toEqual(["a", "b", "c"]);
    expect(screen.selected()).toBe(1);
    expect(backend.argsOf("Hide")).toEqual([]);

    screen.key("ArrowDown");
    expect(screen.hints()).toBe("↵実行⇥クリップボード履歴⌘,設定esc閉じる");
  });

  test("失敗の理由は3秒で消える", async () => {
    backend.handlers.Search = three;
    backend.handlers.Run = () => {
      throw new Error("開けませんでした");
    };
    screen = await openScreen(backend);
    vi.useFakeTimers();

    screen.key("Enter");
    await screen.settle(() => expect(screen.hints()).toBe("開けませんでした"));
    await vi.advanceTimersByTimeAsync(2900);
    expect(screen.hints()).toBe("開けませんでした");
    await vi.advanceTimersByTimeAsync(200);

    expect(screen.hints()).toBe("↵実行⇥クリップボード履歴⌘,設定esc閉じる");
  });
});

describe("キー案内", () => {
  test("↵ は行の動作名、⇥ は次のビューの名前を出す", async () => {
    backend.handlers.Search = () => [item("2", { action: "結果をコピー" })];
    screen = await openScreen(backend);

    expect(screen.hints()).toBe("↵結果をコピー⇥クリップボード履歴⌘,設定esc閉じる");
  });

  test("行がないときは ↵ を出さない", async () => {
    screen = await openScreen(backend);

    expect(screen.hints()).toBe("⇥クリップボード履歴⌘,設定esc閉じる");
  });

  test("消せるビューでは ⌃X を出す", async () => {
    backend.handlers.Search = () => [entry("1")];
    screen = await openScreen(backend, "clipboard");

    expect(screen.hints()).toBe("↵実行⌃X削除⇥ランチャー⌘,設定esc閉じる");
  });

  test("ビューが1つだけなら ⇥ を出さない", async () => {
    backend.handlers.Views = () => [LAUNCHER];
    screen = await openScreen(backend);

    expect(screen.hints()).toBe("⌘,設定esc閉じる");
  });
});

describe("ビューの切り替え", () => {
  test("⇥ で次のビューへ。最後からは先頭へ回る。打った文字は消える", async () => {
    screen = await openScreen(backend);
    screen.type("abc");

    expect(screen.key("Tab").defaultPrevented).toBe(true);
    expect(screen.mode()).toBe("clipboard");
    expect(screen.input().value).toBe("");
    expect(screen.input().placeholder).toBe("履歴を検索");
    await screen.settle(() => expect(backend.argsOf("Search").at(-1)).toEqual(["clipboard", ""]));

    screen.key("Tab");
    expect(screen.mode()).toBe("launcher");
  });

  test("⇧⇥ は前のビューへ。先頭からは最後へ回る", async () => {
    backend.handlers.Views = () => [LAUNCHER, CLIPBOARD, { ...CLIPBOARD, id: "notes", name: "メモ" }];
    screen = await openScreen(backend);

    screen.key("Tab", { shiftKey: true });
    expect(screen.mode()).toBe("notes");
    screen.key("Tab", { shiftKey: true });
    expect(screen.mode()).toBe("clipboard");
    screen.key("Tab");
    screen.key("Tab");
    expect(screen.mode()).toBe("launcher");
  });

  test("右上のボタンでも切り替えられる", async () => {
    screen = await openScreen(backend);

    screen.click(screen.$('#modes [data-mode="clipboard"]')!);
    expect(screen.mode()).toBe("clipboard");
    screen.click(screen.$("#settings-button")!);
    expect(screen.inSettings()).toBe(true);
    screen.click(screen.$("#settings-button")!);
    expect(screen.inSettings()).toBe(false);
    expect(screen.mode()).toBe("clipboard");
  });

  test("⌘, で設定画面へ行き、もう一度押すと元のビューへ戻る", async () => {
    screen = await openScreen(backend, "clipboard");

    expect(screen.key(",", { metaKey: true }).defaultPrevented).toBe(true);
    expect(screen.inSettings()).toBe(true);
    expect(screen.rows()).toHaveLength(0);
    await screen.settle(() => expect(screen.settingRows()).toHaveLength(3));

    screen.key(",", { metaKey: true });
    expect(screen.inSettings()).toBe(false);
    expect(screen.mode()).toBe("clipboard");
  });

  test("⌘⇧, などは設定画面を開かない", async () => {
    screen = await openScreen(backend);

    screen.key(",", { metaKey: true, shiftKey: true });
    screen.key(",", { metaKey: true, ctrlKey: true });

    expect(screen.inSettings()).toBe(false);
  });

  test("Go が知らないビューを指したら、最初のビューを出す", async () => {
    screen = await openScreen(backend);

    screen.show("nope");
    await screen.idle();

    expect(screen.mode()).toBe("launcher");
  });
});

describe("閉じる", () => {
  test("esc は、文字があれば消して検索し直し、なければ閉じる", async () => {
    backend.handlers.Search = (_view, query) => (query ? [] : three());
    screen = await openScreen(backend);
    screen.type("zz");
    await screen.settle(() => expect(screen.rows()).toHaveLength(0));

    screen.key("Escape");
    expect(screen.input().value).toBe("");
    await screen.settle(() => expect(screen.rows()).toHaveLength(3));
    expect(backend.argsOf("Hide")).toEqual([]);

    screen.key("Escape");
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
    expect(screen.rows()).toHaveLength(0);
  });

  test("閉じかけている間に開き直されたら、隠さない", async () => {
    screen = await openScreen(backend);

    screen.key("Escape");
    screen.show("launcher");
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(backend.argsOf("Hide")).toEqual([]);
  });

  test("開き直すと、打った文字は消え、新しい番号で隠す", async () => {
    screen = await openScreen(backend);
    screen.type("abc");

    const token = screen.show("launcher");
    await screen.settle(() => expect(screen.input().value).toBe(""));
    screen.key("Escape");

    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[token]]));
    expect(token).toBe(2);
  });

  test("ウィンドウが入力を失ったら閉じる。ただし開いた直後の 150 ミリ秒は閉じない", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    screen = await openScreen(backend);

    now.mockReturnValue(1100);
    window.dispatchEvent(new Event("blur"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(backend.argsOf("Hide")).toEqual([]);

    now.mockReturnValue(1200);
    window.dispatchEvent(new Event("blur"));
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
  });

  test("開いているときにショートカットが押されたら、同じビューなら閉じ、別のビューなら Go に出し直させる", async () => {
    screen = await openScreen(backend);

    backend.emit("toggle", "clipboard");
    await screen.settle(() => expect(backend.argsOf("Show")).toEqual([["clipboard"]]));
    expect(backend.argsOf("Hide")).toEqual([]);

    backend.emit("toggle", "launcher");
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
  });

  test("Go に閉じるよう言われたら閉じる（スクリーンショットに写り込まないため）", async () => {
    screen = await openScreen(backend);

    backend.emit("close", undefined);
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
    expect(screen.rows()).toHaveLength(0);
  });
});

describe("履歴の削除", () => {
  test("⌃X で選んでいる行を消し、隣の行を選ぶ", async () => {
    let list = [entry("1"), entry("2"), entry("3")];
    backend.handlers.Search = () => list;
    backend.handlers.Remove = (_plugin, id) => {
      list = list.filter((e) => e.id !== id);
    };
    screen = await openScreen(backend, "clipboard");
    screen.key("ArrowDown");

    expect(screen.key("x", { ctrlKey: true }).defaultPrevented).toBe(true);
    await screen.settle(() => expect(screen.titles()).toEqual(["1", "3"]));

    expect(backend.argsOf("Remove")).toEqual([["clipboard", "2"]]);
    expect(screen.selected()).toBe(1);
  });

  test("最後の行を消したら、その前の行を選ぶ", async () => {
    let list = [entry("1"), entry("2")];
    backend.handlers.Search = () => list;
    backend.handlers.Remove = (_plugin, id) => {
      list = list.filter((e) => e.id !== id);
    };
    screen = await openScreen(backend, "clipboard");
    screen.key("ArrowDown");

    screen.key("x", { ctrlKey: true });
    await screen.settle(() => expect(screen.titles()).toEqual(["1"]));

    expect(screen.selected()).toBe(0);
  });
});

describe("履歴の削除が失敗したとき", () => {
  test("行を残し、選んでいた行のまま、理由を出す", async () => {
    quiet();
    backend.handlers.Search = () => [entry("1"), entry("2"), entry("3")];
    backend.handlers.Remove = () => {
      throw new Error("消せませんでした");
    };
    screen = await openScreen(backend, "clipboard");
    screen.key("ArrowDown");

    screen.key("x", { ctrlKey: true });
    await screen.settle(() => expect(screen.hints()).toBe("消せませんでした"));

    expect(screen.titles()).toEqual(["1", "2", "3"]);
    expect(screen.selected()).toBe(1);
  });
});

describe("起動時にビューの一覧を取れなかったとき", () => {
  test("次に開いたときに取り直して、ふつうに出す", async () => {
    quiet();
    let failed = false;
    const views = backend.handlers.Views;
    backend.handlers.Views = () => {
      if (!failed) {
        failed = true;
        throw new Error("まだ用意できていない");
      }
      return views();
    };
    backend.handlers.Search = three;

    screen = await openScreen(backend);

    expect(backend.argsOf("Views")).toHaveLength(2);
    expect(screen.mode()).toBe("launcher");
    expect(screen.titles()).toEqual(["a", "b", "c"]);
  });

  test("取り直しても取れなければ、何も出さないが、esc では閉じられる", async () => {
    quiet();
    backend.handlers.Views = () => {
      throw new Error("用意できない");
    };
    screen = await openScreen(backend, "launcher", () => backend.argsOf("Views").length >= 2);

    expect(screen.rows()).toHaveLength(0);
    screen.key("Tab");
    screen.key("Escape");
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
  });

  test("取れないまま設定を開いても、⇥ で壊れず、esc で閉じられる", async () => {
    quiet();
    backend.handlers.Views = () => {
      throw new Error("用意できない");
    };
    screen = await openScreen(backend, "settings");

    expect(screen.key("Tab").defaultPrevented).toBe(true);
    expect(screen.inSettings()).toBe(true);
    screen.key("Escape");
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
  });
});

describe("プレビュー", () => {
  const previewText = () => screen.text("#preview-body");

  test("返事が来るまでは行の題を出し、来たら中身と、コピー元・経過・大きさを出す", async () => {
    const reply = deferred<PreviewContent>();
    const copied = new Date(Date.now() - 3 * 3600_000 - 1000).toISOString();
    backend.handlers.Search = () => [entry("1", { title: "一行目…", time: copied })];
    backend.handlers.Preview = () => reply.promise;
    screen = await openScreen(backend, "clipboard");

    expect(previewText()).toBe("一行目…");
    expect(backend.argsOf("Preview")).toEqual([["clipboard", "1"]]);

    reply.resolve({ text: "一行目\n二行目", left: "Safari からコピー", right: "7 文字" });
    await screen.settle(() => expect(previewText()).toBe("一行目\n二行目"));
    expect(screen.text("#meta-source")).toBe("Safari からコピー、3時間前");
    expect(screen.text("#meta-size")).toBe("7 文字");
  });

  test("画像の行は、返事が来るまで何も出さず、来たら画像を出す", async () => {
    const reply = deferred<PreviewContent>();
    backend.handlers.Search = () => [entry("1", { title: "画像 10 × 10", thumb: "/plugin/clipboard/thumb/1" })];
    backend.handlers.Preview = () => reply.promise;
    screen = await openScreen(backend, "clipboard");

    expect(previewText()).toBe("");
    expect(screen.$("#preview-body img")).toBeNull();

    reply.resolve({ image: "/plugin/clipboard/image/1", right: "10 × 10" });
    await screen.settle(() => expect(screen.$("#preview-body img")?.getAttribute("src")).toBe("/plugin/clipboard/image/1"));
  });

  describe("画像の読み込み", () => {
    const image = () => screen.$<HTMLImageElement>("#preview-body img");
    const load = () => image()!.dispatchEvent(new Event("load"));

    async function moveTo(key: string | null, src: string) {
      if (key) screen.key(key);
      await screen.settle(() => expect(image()?.getAttribute("src")).toBe(src));
      expect(image()!.hidden).toBe(true);
    }

    beforeEach(async () => {
      backend.handlers.Search = () => [entry("1", { thumb: "/thumb/1" }), entry("2", { thumb: "/thumb/2" })];
      backend.handlers.Preview = (_plugin, id) => ({ image: "/image/" + id });
      screen = await openScreen(backend, "clipboard");
      await moveTo(null, "/image/1");
    });

    test("読み込み途中の画像から、取得済みの別の画像に移っても、その画像を出す", async () => {
      load();
      await screen.settle(() => expect(image()!.hidden).toBe(false));

      await moveTo("ArrowDown", "/image/2");
      await moveTo("ArrowUp", "/image/1");
      load();
      await screen.settle(() => expect(image()!.hidden).toBe(false));
    });

    test("読み終わっても、描ける用意ができるまでは出さない", async () => {
      const decoding = deferred<void>();
      vi.spyOn(image()!, "decode").mockReturnValue(decoding.promise);
      load();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(image()!.hidden).toBe(true);
      decoding.resolve(undefined);
      await screen.settle(() => expect(image()!.hidden).toBe(false));
    });

    test("読み終わった画像は、decode() を断られても出す", async () => {
      vi.spyOn(image()!, "decode").mockRejectedValue(new Error("断る"));
      load();
      await screen.settle(() => expect(image()!.hidden).toBe(false));
    });

    test("読めなかった画像は出さず、次に選んだ画像は出す", async () => {
      image()!.dispatchEvent(new Event("error"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(image()!.hidden).toBe(true);

      await moveTo("ArrowDown", "/image/2");
      load();
      await screen.settle(() => expect(image()!.hidden).toBe(false));
    });
  });

  test("一度出した行のプレビューは取り直さない。開き直したら取り直す", async () => {
    backend.handlers.Search = () => [entry("1"), entry("2")];
    backend.handlers.Preview = (_plugin, id) => ({ text: "中身" + id });
    screen = await openScreen(backend, "clipboard");
    await screen.settle(() => expect(previewText()).toBe("中身1"));

    screen.key("ArrowDown");
    await screen.settle(() => expect(previewText()).toBe("中身2"));
    screen.key("ArrowUp");
    expect(previewText()).toBe("中身1");
    expect(backend.argsOf("Preview")).toEqual([
      ["clipboard", "1"],
      ["clipboard", "2"],
    ]);

    screen.show("clipboard");
    await screen.settle(() => expect(backend.argsOf("Preview")).toHaveLength(3));
  });

  test("行を移ったあとに届いた前の行の返事は出さない", async () => {
    const first = deferred<PreviewContent>();
    backend.handlers.Search = () => [entry("1"), entry("2")];
    backend.handlers.Preview = (_plugin, id) => (id === "1" ? first.promise : { text: "中身2" });
    screen = await openScreen(backend, "clipboard");

    screen.key("ArrowDown");
    await screen.settle(() => expect(previewText()).toBe("中身2"));
    first.resolve({ text: "中身1" });
    await screen.idle();

    expect(previewText()).toBe("中身2");
  });

  test("プレビューのないビューでは取りに行かない", async () => {
    backend.handlers.Search = three;
    screen = await openScreen(backend);

    expect(backend.argsOf("Preview")).toEqual([]);
  });
});

describe("Go からの変更の知らせ", () => {
  test("出しているビューなら、選んでいる行を保ったまま検索し直し、プレビューも取り直す", async () => {
    let list = [entry("1"), entry("2")];
    backend.handlers.Search = () => list;
    backend.handlers.Preview = (_plugin, id) => ({ text: "中身" + id });
    screen = await openScreen(backend, "clipboard");
    screen.key("ArrowDown");
    await screen.settle(() => expect(backend.argsOf("Preview")).toHaveLength(2));

    list = [entry("0"), entry("1"), entry("2")];
    backend.emit("changed", CLIPBOARD.id);
    await screen.settle(() => expect(screen.titles()).toEqual(["0", "1", "2"]));

    expect(screen.selected()).toBe(2);
    expect(backend.argsOf("Preview").at(-1)).toEqual(["clipboard", "2"]);
    expect(backend.argsOf("Preview")).toHaveLength(3);
  });

  test("選んでいた行がなくなったら、先頭を選ぶ", async () => {
    let list = [entry("1"), entry("2")];
    backend.handlers.Search = () => list;
    screen = await openScreen(backend, "clipboard");
    screen.key("ArrowDown");

    list = [entry("1"), entry("3")];
    backend.emit("changed", CLIPBOARD.id);
    await screen.settle(() => expect(screen.titles()).toEqual(["1", "3"]));

    expect(screen.selected()).toBe(0);
  });

  test("ほかのビューの知らせでは検索し直さない", async () => {
    screen = await openScreen(backend);
    const searches = backend.argsOf("Search").length;

    backend.emit("changed", CLIPBOARD.id);
    await screen.idle();

    expect(backend.argsOf("Search")).toHaveLength(searches);
  });
});
