import { afterEach, describe, expect, test } from "vitest";
import type { OptionResult, SettingsView } from "../api/wails";
import { SETTINGS, deferred } from "../test/backend";
import { openScreen, type Screen } from "../test/screen";
import { backend } from "../test/setup";

let screen: Screen;
afterEach(() => screen?.dispose());

const NOTE_SHORTCUT =
  "ほかのアプリや macOS が使っているキーと重なると、うまく動かないことがあります。\n" +
  "既定の ⌃Space は macOS の入力ソースの切り替えと、⌘Space は Spotlight と重なります。\n" +
  "使うときは、先にシステム設定でそちらのショートカットをオフにしてください。";
const NOTE_RECORDING = "割り当てたいキーを押してください。⌘ ⌃ ⌥ のいずれかと、英数字・Space・F1〜F20 を組み合わせます。";
const COUNT = "setting-clipboard-maxEntries";

// Go の設定の代わり。値を変えると、次の Settings の返事に反映する。
function serveSettings(start: SettingsView = SETTINGS) {
  const state = structuredClone(start);
  backend.handlers.Settings = () => structuredClone(state);
  backend.handlers.SetOption = (plugin, option, value) => {
    const found = state.options.find((o) => o.plugin === plugin && o.id === option)!;
    found.value = value;
    return { applied: true, warning: "" };
  };
  return state;
}

async function openSettings() {
  screen = await openScreen(backend, "settings");
  await screen.settle(() => expect(screen.settingRows()).toHaveLength(3));
  return screen;
}

const row = (id: string) => screen.$("#" + id)!;
const down = (times: number) => {
  for (let i = 0; i < times; i++) screen.key("ArrowDown");
};

describe("設定画面の表示", () => {
  test("ショートカット、区切り、設定項目の順に並び、先頭を選んでいる", async () => {
    await openSettings();

    expect(screen.settingRows().map((r) => r.id)).toEqual(["setting-launcher", "setting-clipboard", COUNT]);
    expect(screen.$("#settings-list [role=presentation]")!.nextElementSibling!.id).toBe(COUNT);
    expect(screen.selectedSetting()).toBe("setting-launcher");
    expect(row("setting-launcher").textContent).toBe("ランチャーを開く⌥Space");
    expect(row(COUNT).textContent).toBe("残す件数200 件");
    expect(screen.text("#title")).toBe("設定");
    expect(screen.text("#usage-amount")).toBe("クリップボード履歴 3 件・1.2 KB");
    expect(screen.text("#usage-dir")).toBe("~/Library/Application Support/MiniLauncher");
    expect(document.activeElement).toBe(screen.$("#settings-list"));
    expect(screen.$("#settings-list")!.getAttribute("aria-activedescendant")).toBe("setting-launcher");
  });

  test("ショートカットの行には、そのビューの記号を出す", async () => {
    await openSettings();

    expect(row("setting-launcher").querySelector("path")!.getAttribute("d")).toBe("M1 1");
    expect(row("setting-clipboard").querySelector("path")!.getAttribute("d")).toBe("M2 2");
  });

  test("説明とキー案内は、選んでいる行に合わせて変わる", async () => {
    await openSettings();
    expect(screen.note()).toBe(NOTE_SHORTCUT);
    expect(screen.hints()).toBe("↵キーを変更⇥ランチャーesc閉じる");

    down(1);
    expect(screen.hints()).toBe("↵キーを変更⌫既定に戻す⇥ランチャーesc閉じる");

    down(1);
    expect(screen.note()).toBe("これより古い履歴は消えます。");
    expect(screen.hints()).toBe("← →変更⇥ランチャーesc閉じる");
  });

  test("↓ ↑ と ⌃N ⌃P で行を選び、端では止まる", async () => {
    await openSettings();

    expect(screen.key("n", { ctrlKey: true }).defaultPrevented).toBe(true);
    down(5);
    expect(screen.selectedSetting()).toBe(COUNT);
    screen.key("p", { ctrlKey: true });
    screen.key("ArrowUp");
    screen.key("ArrowUp");
    expect(screen.selectedSetting()).toBe("setting-launcher");
  });

  test("マウスは、開いた直後の1回を除いて、動いた先の行を選ぶ", async () => {
    await openSettings();

    screen.move(row(COUNT), 10, 10);
    expect(screen.selectedSetting()).toBe("setting-launcher");
    screen.move(row(COUNT), 10, 12);
    expect(screen.selectedSetting()).toBe(COUNT);
  });
});

describe("設定画面から出る", () => {
  test("⇥ は最初のビューへ、esc は閉じる", async () => {
    await openSettings();

    expect(screen.key("Tab").defaultPrevented).toBe(true);
    expect(screen.inSettings()).toBe(false);
    expect(screen.mode()).toBe("launcher");

    screen.key(",", { metaKey: true });
    await screen.settle(() => expect(screen.settingRows()).toHaveLength(3));
    screen.key("Escape");
    await screen.settle(() => expect(backend.argsOf("Hide")).toEqual([[screen.token()]]));
    expect(screen.settingRows()).toHaveLength(0);
  });

  test("設定に行が 1 つもなくても、↵ ← → ⌫ で壊れない", async () => {
    backend.handlers.Settings = () => ({ ...SETTINGS, shortcuts: [], options: [] });
    screen = await openScreen(backend, "settings");
    expect(screen.settingRows()).toHaveLength(0);

    for (const key of ["Enter", "ArrowLeft", "ArrowRight", "Backspace", "ArrowDown"]) {
      expect(screen.key(key).defaultPrevented).toBe(true);
    }
    await screen.idle();
    expect(screen.inSettings()).toBe(true);
  });

  test("設定を読み込む前でも、esc と ⇥ は効く", async () => {
    backend.handlers.Settings = () => deferred<SettingsView>().promise;
    screen = await openScreen(backend, "settings");

    screen.key("ArrowDown");
    screen.key("Tab");

    expect(screen.inSettings()).toBe(false);
  });
});

describe("値の変更", () => {
  test("→ ← で隣の値にして保存し、読み直す。端では何もしない", async () => {
    serveSettings();
    await openSettings();
    down(2);

    expect(screen.key("ArrowRight").defaultPrevented).toBe(true);
    await screen.settle(() => expect(row(COUNT).textContent).toBe("残す件数500 件"));
    expect(backend.argsOf("SetOption")).toEqual([["clipboard", "maxEntries", 500, false]]);
    expect(screen.hints()).toBe("← →変更⌫既定に戻す⇥ランチャーesc閉じる");

    screen.key("ArrowRight");
    await screen.idle();
    expect(backend.argsOf("SetOption")).toHaveLength(1);
  });

  test("値の前後のボタンでも変えられる。端のボタンは押せない", async () => {
    serveSettings();
    await openSettings();
    const [less, more] = row(COUNT).querySelectorAll<HTMLButtonElement>("[data-step]");
    expect(less.getAttribute("aria-label")).toBe("減らす");
    expect(more.getAttribute("aria-label")).toBe("増やす");

    screen.click(more);
    await screen.settle(() => expect(row(COUNT).textContent).toBe("残す件数500 件"));

    expect(screen.selectedSetting()).toBe(COUNT);
    expect(row(COUNT).querySelectorAll<HTMLButtonElement>("[data-step]")[1].disabled).toBe(true);
    expect(row(COUNT).querySelectorAll<HTMLButtonElement>("[data-step]")[0].disabled).toBe(false);
  });

  test("⌫ で既定の値に戻す。既定のままの行では何もしない", async () => {
    const state = serveSettings();
    state.options[0].value = 500;
    await openSettings();
    down(2);

    screen.key("Backspace");
    await screen.settle(() => expect(row(COUNT).textContent).toBe("残す件数200 件"));
    expect(backend.argsOf("SetOption")).toEqual([["clipboard", "maxEntries", 200, false]]);

    screen.key("Delete");
    await screen.idle();
    expect(backend.argsOf("SetOption")).toHaveLength(1);
  });

  test("保存に失敗したら理由を出し、値は Go の持つものに戻す", async () => {
    serveSettings();
    backend.handlers.SetOption = () => {
      throw new Error("保存できませんでした");
    };
    await openSettings();
    down(2);

    screen.key("ArrowRight");
    await screen.settle(() => expect(screen.note()).toBe("保存できませんでした"));

    expect(row(COUNT).textContent).toBe("残す件数200 件");
    screen.key("ArrowUp");
    expect(screen.note()).toBe(NOTE_SHORTCUT);
  });
});

describe("履歴が消える変更の確認", () => {
  const WARNING = "履歴 12 件が消えます。";

  async function openPending() {
    serveSettings();
    const apply = backend.handlers.SetOption;
    backend.handlers.SetOption = (plugin, option, value, confirmed): OptionResult | Promise<OptionResult> =>
      confirmed ? apply(plugin, option, value, confirmed) : { applied: false, warning: WARNING };
    await openSettings();
    down(2);
    screen.key("ArrowLeft");
    await screen.settle(() => expect(screen.note()).toBe(WARNING));
  }

  test("確かめが要る値は保存せず、変更後の値と警告と「消して変更」を出す", async () => {
    await openPending();

    expect(row(COUNT).textContent).toBe("残す件数50 件消して変更");
    expect(screen.hints()).toBe("↵消して変更esc取り消し");
    expect(backend.argsOf("SetOption")).toEqual([["clipboard", "maxEntries", 50, false]]);
    expect(backend.argsOf("Settings")).toHaveLength(1);
  });

  test("↵ で確かめ済みとして保存する", async () => {
    await openPending();

    screen.key("Enter");
    await screen.settle(() => expect(screen.note()).toBe("これより古い履歴は消えます。"));

    expect(backend.argsOf("SetOption").at(-1)).toEqual(["clipboard", "maxEntries", 50, true]);
    expect(row(COUNT).textContent).toBe("残す件数50 件");
  });

  test("「消して変更」のボタンでも保存する", async () => {
    await openPending();

    screen.click(row(COUNT).querySelector("[data-confirm]")!);
    await screen.settle(() => expect(backend.argsOf("SetOption").at(-1)).toEqual(["clipboard", "maxEntries", 50, true]));
  });

  test("esc は取り消すだけで、設定画面は閉じない", async () => {
    await openPending();

    expect(screen.key("Escape").defaultPrevented).toBe(true);
    await screen.idle();

    expect(row(COUNT).textContent).toBe("残す件数200 件");
    expect(screen.note()).toBe("これより古い履歴は消えます。");
    expect(screen.inSettings()).toBe(true);
    expect(backend.argsOf("Hide")).toEqual([]);
  });

  test("元の値まで戻すと、Go に聞かずに取り消す", async () => {
    await openPending();

    screen.key("ArrowRight");
    await screen.settle(() => expect(row(COUNT).textContent).toBe("残す件数200 件"));

    expect(backend.argsOf("SetOption")).toHaveLength(1);
    expect(screen.hints()).toBe("← →変更⇥ランチャーesc閉じる");
  });

  test("ほかの行へ移ると取り消す", async () => {
    await openPending();

    screen.key("ArrowUp");

    expect(row(COUNT).textContent).toBe("残す件数200 件");
    expect(screen.note()).toBe(NOTE_SHORTCUT);
  });

  test("確かめを待つ間は、Go から変更の知らせが来ても読み直さない", async () => {
    await openPending();

    backend.emit("changed", "clipboard");
    await screen.idle();

    expect(backend.argsOf("Settings")).toHaveLength(1);
    expect(screen.note()).toBe(WARNING);
  });
});

describe("キーの記録", () => {
  async function startRecording() {
    await openSettings();
    expect(screen.key("Enter").defaultPrevented).toBe(true);
    await screen.settle(() => expect(backend.argsOf("SuspendShortcuts")).toHaveLength(1));
  }

  test("↵ で記録を始め、その間はグローバルショートカットを止める", async () => {
    await startRecording();

    expect(row("setting-launcher").textContent).toBe("ランチャーを開くキーを押してください");
    expect(screen.note()).toBe(NOTE_RECORDING);
    expect(screen.hints()).toBe("esc取り消し");
  });

  test("押している修飾キーを見せる", async () => {
    await startRecording();

    screen.key("Control", { ctrlKey: true });
    screen.key("Alt", { ctrlKey: true, altKey: true });
    await screen.settle(() => expect(row("setting-launcher").textContent).toBe("ランチャーを開く⌃⌥＋ キー"));

    screen.keyup("Alt", { ctrlKey: true });
    screen.keyup("Control");
    await screen.settle(() => expect(row("setting-launcher").textContent).toBe("ランチャーを開くキーを押してください"));
  });

  test("キーを押すと、修飾キーを決まった順に並べて保存し、ショートカットを戻して読み直す", async () => {
    await startRecording();

    screen.key("√", { code: "KeyV", metaKey: true, shiftKey: true, altKey: true, ctrlKey: true });
    await screen.settle(() => expect(backend.argsOf("ResumeShortcuts")).toHaveLength(1));

    expect(backend.argsOf("SetShortcut")).toEqual([["launcher", "Ctrl+Option+Shift+Cmd+V"]]);
    await screen.settle(() => expect(backend.argsOf("Settings")).toHaveLength(2));
    expect(screen.note()).toBe(NOTE_SHORTCUT);
    expect(screen.hints()).toBe("↵キーを変更⇥ランチャーesc閉じる");
  });

  test("記録できないキーは、そのままの名前で Go に判断させる", async () => {
    await startRecording();
    backend.handlers.SetShortcut = () => {
      throw new Error("使えないキーです");
    };

    screen.key("Tab", { code: "Tab" });
    screen.key(",", { code: "Comma", metaKey: true });
    screen.key("1", { code: "Numpad1", ctrlKey: true });
    await screen.settle(() => expect(backend.argsOf("SetShortcut")).toHaveLength(3));

    expect(backend.argsOf("SetShortcut")).toEqual([
      ["launcher", "Tab"],
      ["launcher", "Cmd+Comma"],
      ["launcher", "Ctrl+Numpad1"],
    ]);
    expect(screen.inSettings()).toBe(true);
  });

  test("押しっぱなしの繰り返しと、入力ソースの切り替えキーは無視する", async () => {
    await startRecording();

    screen.key("v", { code: "KeyV", ctrlKey: true, repeat: true });
    screen.key("Eisu", { code: "Lang2" });
    screen.key("KanaMode", { code: "Lang1" });
    await screen.idle();

    expect(backend.argsOf("SetShortcut")).toEqual([]);
    expect(row("setting-launcher").textContent).toBe("ランチャーを開くキーを押してください");
  });

  test("Go に断られたら理由を出して、記録を続ける", async () => {
    await startRecording();
    backend.handlers.SetShortcut = () => {
      throw new Error("ほかのショートカットと重なっています");
    };

    screen.key("Control", { ctrlKey: true });
    screen.key("c", { code: "KeyC", ctrlKey: true, altKey: true });
    await screen.settle(() =>
      expect(screen.note()).toBe("ほかのショートカットと重なっています\n別のキーを押すか、esc で取り消してください。"),
    );

    expect(row("setting-launcher").textContent).toBe("ランチャーを開くキーを押してください");
    expect(backend.argsOf("ResumeShortcuts")).toEqual([]);
    expect(screen.hints()).toBe("esc取り消し");
  });

  test("esc は記録だけを取り消す。修飾キーつきの esc は記録する", async () => {
    await startRecording();

    screen.key("Escape", { code: "Escape", ctrlKey: true });
    await screen.settle(() => expect(backend.argsOf("SetShortcut")).toEqual([["launcher", "Ctrl+Escape"]]));
    await screen.settle(() => expect(backend.argsOf("ResumeShortcuts")).toHaveLength(1));

    screen.key("Enter");
    await screen.settle(() => expect(backend.argsOf("SuspendShortcuts")).toHaveLength(2));
    screen.key("Escape", { code: "Escape" });
    await screen.settle(() => expect(backend.argsOf("ResumeShortcuts")).toHaveLength(2));

    expect(backend.argsOf("SetShortcut")).toHaveLength(1);
    expect(screen.inSettings()).toBe(true);
    expect(backend.argsOf("Hide")).toEqual([]);
  });

  test("記録中にほかの行を押すと、記録をやめてその行を選ぶ", async () => {
    await startRecording();

    screen.click(row(COUNT));
    await screen.settle(() => expect(backend.argsOf("ResumeShortcuts")).toHaveLength(1));

    expect(screen.selectedSetting()).toBe(COUNT);
    expect(row("setting-launcher").textContent).toBe("ランチャーを開く⌥Space");
  });

  test("記録中はマウスを動かしても行を移らない", async () => {
    await startRecording();

    screen.move(row(COUNT), 10, 10);
    screen.move(row(COUNT), 10, 12);

    expect(screen.selectedSetting()).toBe("setting-launcher");
  });

  test("ショートカットの行を押すと記録を始める", async () => {
    await openSettings();

    screen.click(row("setting-clipboard"));
    await screen.settle(() => expect(backend.argsOf("SuspendShortcuts")).toHaveLength(1));

    expect(row("setting-clipboard").textContent).toBe("クリップボード履歴キーを押してください");
  });

  test("記録中に画面が閉じたら、グローバルショートカットを戻す", async () => {
    await startRecording();

    window.dispatchEvent(new Event("blur"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    window.dispatchEvent(new Event("blur"));
    await screen.settle(() => expect(backend.argsOf("Hide")).toHaveLength(1));

    expect(backend.argsOf("ResumeShortcuts")).toHaveLength(1);
  });

  test("⌫ でショートカットを既定に戻す。既定のままの行では何もしない", async () => {
    await openSettings();

    screen.key("Backspace");
    await screen.idle();
    expect(backend.argsOf("ResetShortcut")).toEqual([]);

    down(1);
    screen.key("Backspace");
    await screen.settle(() => expect(backend.argsOf("ResetShortcut")).toEqual([["clipboard"]]));
    await screen.settle(() => expect(backend.argsOf("Settings")).toHaveLength(2));
  });

  test("既定に戻せなかったら理由を出す", async () => {
    backend.handlers.ResetShortcut = () => {
      throw new Error("戻せませんでした");
    };
    await openSettings();
    down(1);

    screen.key("Backspace");

    await screen.settle(() => expect(screen.note()).toBe("戻せませんでした"));
  });
});

describe("Go からの変更の知らせ", () => {
  test("設定画面を出している間は、どのビューの知らせでも読み直す", async () => {
    const state = serveSettings();
    await openSettings();

    state.summary = "クリップボード履歴 4 件・1.5 KB";
    backend.emit("changed", "clipboard");

    await screen.settle(() => expect(screen.text("#usage-amount")).toBe("クリップボード履歴 4 件・1.5 KB"));
  });
});
