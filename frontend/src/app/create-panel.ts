import { createMemo, createSignal, flush, onSettled } from "solid-js";
import { api, errorText, on, type Item, type View } from "../api/wails";
import { createLauncher, keyOf } from "../features/launcher/create-launcher";
import { createSettings } from "../features/settings/create-settings";
import { GLYPH_SETTINGS } from "../ui/glyph";
import type { HintSpec } from "../ui/hints";
import { ctrlOnly, rowStep } from "../ui/input";

const SETTINGS = "settings";

// ウィンドウが隠れていると描画が止まるので、待ち時間には上限をつける。
const painted = () =>
  Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise((resolve) => setTimeout(resolve, 120)),
  ]);

const isSettingsKey = (event: KeyboardEvent) =>
  event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (event.key === "," || event.code === "Comma");

// ウィンドウ1枚ぶんの状態。いまのモード（一覧のビューか設定画面か）、開く・閉じる、↵ での実行、
// キーと Go からのイベントの振り分けを受け持ち、一覧（launcher）と設定（settings）をつなぐ。
export function createPanel() {
  let input!: HTMLInputElement;
  let listEl!: HTMLUListElement;
  let settingsList!: HTMLElement;

  const [views, setViews] = createSignal<View[]>([]);
  const [mode, setMode] = createSignal("launcher");
  const view = createMemo(() => views().find((v) => v.id === mode()));
  const inSettings = () => mode() === SETTINGS;

  let returnMode = "launcher";
  // Go が "show" のたびに渡す番号。閉じるときに添えて、そのあと開き直していたら Go が隠さないようにする。
  let openToken = 0;
  let closeSeq = 0;
  let blanked = false;
  let openedAt = 0;

  const launcher = createLauncher({ view, query: () => input.value, blanked: () => blanked });
  const settings = createSettings(views);

  const nextView = (step = 1) => {
    const list = views();
    const index = Math.max(0, list.findIndex((v) => v.id === mode()));
    return list[(index + step + list.length) % list.length];
  };
  const focusTarget = () => (inSettings() ? settingsList : input);

  const hints = createMemo(() => {
    if (inSettings()) return { list: settings.hints().list, escape: settings.hints().escape, flash: "" };
    const current = view();
    const item = launcher.current();
    const list: HintSpec[] = [];
    if (current) {
      if (item) list.push({ kbd: "↵", label: item.action || "実行" });
      if (item && current.removable) list.push({ kbd: "⌃X", label: "削除" });
      if (views().length > 1) list.push({ kbd: "⇥", label: nextView().name });
      list.push({ kbd: "⌘,", label: "設定" });
    }
    return { list, escape: "閉じる", flash: launcher.flashText() };
  });

  function changeMode(next: string) {
    const known = views().some((v) => v.id === next) || next === SETTINGS;
    const target = known ? next : (views()[0]?.id ?? mode());
    setMode(target);
    launcher.clearFlash();
    flush();
  }

  // WebView は隠れている間は描き直さない。そのため空にしてから閉じないと、
  // 次に開いた瞬間に前回の検索結果が一瞬見えてしまう。
  async function blank() {
    blanked = true;
    input.value = "";
    launcher.clear();
    settings.close();
    await painted();
  }

  async function closePanel() {
    const seq = ++closeSeq;
    const token = openToken;
    await blank();
    if (seq === closeSeq) api.hide(token).catch(console.error);
  }

  async function activate(item?: Item) {
    if (!item) return;
    const seq = ++closeSeq;
    const token = openToken;
    const typed = input.value;
    const action = api.run(item.plugin, item.id, item.data ?? "");
    action.catch(() => {});
    await blank();
    try {
      await action;
    } catch (err) {
      if (seq !== closeSeq) return;
      blanked = false;
      if (!view()) return;
      input.value = typed;
      await launcher.refresh(keyOf(item));
      launcher.flash(errorText(err));
      return;
    }
    if (seq === closeSeq) api.hide(token).catch(console.error);
  }

  function showMode(next: string) {
    if (!inSettings()) returnMode = mode();
    settings.close();
    input.value = "";
    changeMode(next);
    if (inSettings()) {
      launcher.clear();
      settings.open();
    } else {
      listEl.scrollTop = 0;
      launcher.refresh();
    }
    focusTarget().focus();
  }

  function switchMode(next: string) {
    if (next !== mode() && !blanked) showMode(next);
  }

  const toggleSettings = () => switchMode(inSettings() ? returnMode : SETTINGS);

  function openPanel(next: string) {
    closeSeq++;
    blanked = false;
    openedAt = performance.now();
    launcher.reopen();
    showMode(next);
  }

  function settingsKeydown(event: KeyboardEvent) {
    if (!settings.recording() && isSettingsKey(event)) toggleSettings();
    else if (settings.keydown(event)) return true;
    else if (event.key === "Escape") closePanel();
    else if (event.key === "Tab") {
      if (views().length > 0) switchMode(views()[0].id);
    } else return false;
    return true;
  }

  function keydown(event: KeyboardEvent) {
    if (inSettings()) {
      if (settingsKeydown(event)) event.preventDefault();
      return;
    }
    if (!view()) {
      // ビューの一覧を取れなかったとき。出せるものはないが、閉じることはできるようにする。
      if (event.key === "Escape") {
        closePanel();
        event.preventDefault();
      }
      return;
    }

    if (document.activeElement !== input && !event.metaKey) input.focus();

    // 日本語入力の変換中は、Enter・矢印・Esc を IME に任せる。
    // WebKit は確定の Enter で isComposing が false になるため keyCode 229 も見る。
    if (event.isComposing || event.keyCode === 229) return;

    const step = rowStep(event);
    if (isSettingsKey(event)) toggleSettings();
    else if (step) launcher.select(launcher.selected() + step);
    else if (event.key === "Enter") launcher.searched().then(() => activate(launcher.current()));
    else if (event.key === "Tab") switchMode(nextView(event.shiftKey ? -1 : 1).id);
    else if (event.key === "Escape") {
      if (input.value) {
        input.value = "";
        launcher.refresh();
      } else closePanel();
    } else if (ctrlOnly(event) && event.key.toLowerCase() === "x" && view()!.removable) launcher.remove();
    else return;
    event.preventDefault();
  }

  const nothingSelected = () => {
    const selection = window.getSelection();
    return !selection || selection.isCollapsed;
  };

  async function loadViews() {
    const list = await api.views();
    setViews(list);
    flush();
    if (list.length === 0) return;
    returnMode = list[0].id;
    changeMode(list[0].id);
    await launcher.refresh();
  }

  // ビューの一覧と最初の検索が済むのを待つ。起動時に取れなかったら、開くたびに取り直す。
  let loading: Promise<void> | undefined;
  const load = () =>
    (loading ??= loadViews()
      .catch(console.error)
      .finally(() => (loading = undefined)));
  async function ready() {
    await loading;
    if (views().length === 0) await load();
  }

  onSettled(() => {
    load();

    const offs = [
      on("show", async (data: { view: string; token: number }) => {
        await ready();
        openToken = data.token;
        openPanel(data.view);
      }),
      // 開いているときにショートカットが押された。同じビューなら閉じ、ほかのビューなら Go に出し直してもらう。
      on("toggle", async (next: string) => {
        await ready();
        if (!blanked && mode() === next) closePanel();
        else api.show(next).catch(console.error);
      }),
      // スクリーンショットを撮る前に、写り込まないよう閉じる。
      on("close", () => {
        if (!blanked) closePanel();
      }),
      on("changed", (changed: string) => {
        if (inSettings()) {
          settings.refresh();
          return;
        }
        if (mode() !== changed) return;
        // 同じ行でも中身（コピー元のアプリなど）が変わっていることがあるので、プレビューは取り直す。
        launcher.forgetPreviews();
        launcher.refresh(keyOf(launcher.current()));
      }),
    ];

    const listeners: [EventTarget, string, (event: any) => void][] = [
      [document, "keydown", keydown],
      [document, "keyup", (event: KeyboardEvent) => settings.keyup(event)],
      [
        document,
        "mousedown",
        (event: MouseEvent) => {
          if (event.target !== input && !launcher.inPreviewText(event.target)) event.preventDefault();
        },
      ],
      [
        document,
        "mouseup",
        () => {
          if (!inSettings() && document.activeElement !== input && nothingSelected()) input.focus();
        },
      ],
      [window, "focus", () => focusTarget().focus()],
      [
        window,
        "blur",
        () => {
          if (performance.now() - openedAt > 150) closePanel();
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
    views,
    mode,
    view,
    inSettings,
    launcher,
    settings,
    hints,
    glyph: () => (inSettings() ? GLYPH_SETTINGS : view()?.glyph),
    switchMode,
    toggleSettings,
    pick(index: number) {
      launcher.select(index, false);
      activate(launcher.current());
    },
    bindInput: (el: HTMLInputElement) => (input = el),
    bindList: (el: HTMLUListElement) => (listEl = el),
    bindSettingsList: (el: HTMLElement) => (settingsList = el),
  };
}
