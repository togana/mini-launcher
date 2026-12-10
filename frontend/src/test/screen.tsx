import { render } from "@solidjs/web";
import { vi } from "vitest";
import { App } from "../app/app";
import type { Backend } from "./backend";

type KeyInit = KeyboardEventInit & { keyCode?: number };

// 画面をユーザーと同じ入口（キー、入力、クリック、Go からのイベント）で動かし、
// 検証スキルと同じ id・role で読む。
export async function openScreen(backend: Backend, view = "launcher") {
  document.body.innerHTML = '<div id="root"></div>';
  const dispose = render(() => <App />, document.getElementById("root")!);
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
  const text = (selector: string) => $(selector)?.textContent ?? "";

  let token = 0;
  const screen = {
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

    key(key: string, init: KeyInit = {}) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      if (init.keyCode !== undefined) Object.defineProperty(event, "keyCode", { value: init.keyCode });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event;
    },
    keyup(key: string, init: KeyInit = {}) {
      document.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, ...init }));
    },
    type(value: string) {
      const input = screen.input();
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    click(el: Element) {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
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
    // 検索の返事や描き直しが落ち着くまで待つ。
    settle: (check: () => void) => vi.waitFor(check, { timeout: 1000, interval: 5 }),
    // 起きないことを確かめる前に、進行中の処理を流しきる。
    idle: () => new Promise((resolve) => setTimeout(resolve, 20)),
  };

  await vi.waitFor(() => {
    if (backend.listening("show") === 0) throw new Error("画面が Go のイベントを待ち始めていない");
  });
  // 画面は起動時に1回検索してから "show" を処理する。"show" のあとの呼び出しが出るまで待つ。
  const opened = () => (view === "settings" ? backend.argsOf("Settings").length >= 1 : backend.argsOf("Search").length >= 2);
  screen.show(view);
  await vi.waitFor(() => {
    if (!opened()) throw new Error(`${view} が開いていない`);
  });
  await screen.idle();
  return screen;
}

export type Screen = Awaited<ReturnType<typeof openScreen>>;
