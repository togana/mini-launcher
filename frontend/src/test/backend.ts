import { vi } from "vitest";
import type { EditorShot, Item, OptionResult, PreviewContent, SettingsView, View } from "../api/wails";

// Go 側の代わり。@wailsio/runtime の Call.ByName と Events.On が、これを呼ぶ。
// 画面が Go に何を頼んだか（calls）を残し、返事（handlers）と Go からのイベント（emit）を差し替えられる。
// 画面が fetch で送るもの（注釈を入れた画像）は、posts に残り、返事は respond で差し替えられる。
// 送っている途中で画面がやめたものは、aborted にも残る。
type Handlers = {
  Views: () => View[] | Promise<View[]>;
  Search: (view: string, query: string) => Item[] | null | Promise<Item[] | null>;
  Preview: (plugin: string, id: string) => PreviewContent | Promise<PreviewContent>;
  Run: (plugin: string, id: string, data: string) => void | Promise<void>;
  Remove: (plugin: string, id: string) => void | Promise<void>;
  Show: (view: string) => void | Promise<void>;
  Hide: (token: number) => void | Promise<void>;
  Settings: () => SettingsView | Promise<SettingsView>;
  SetOption: (plugin: string, option: string, value: number, confirmed: boolean) => OptionResult | Promise<OptionResult>;
  SetShortcut: (id: string, accelerator: string) => void | Promise<void>;
  ResetShortcut: (id: string) => void | Promise<void>;
  SuspendShortcuts: () => void | Promise<void>;
  ResumeShortcuts: () => void | Promise<void>;
  EditorShot: () => EditorShot | null | Promise<EditorShot | null>;
  EditorReady: (token: number) => void | Promise<void>;
  EditorClose: (token: number) => void | Promise<void>;
};

type Post = { url: string; method: string; body: unknown };

export const LAUNCHER: View = {
  id: "launcher",
  name: "ランチャー",
  glyph: "M1 1",
  placeholder: "計算式、アプリ名を入力",
  empty: "",
  preview: false,
  removable: false,
};

export const CLIPBOARD: View = {
  id: "clipboard",
  name: "クリップボード履歴",
  glyph: "M2 2",
  placeholder: "履歴を検索",
  empty: "まだ履歴がありません",
  preview: true,
  removable: true,
};

export const SETTINGS: SettingsView = {
  shortcuts: [
    { id: "launcher", label: "ランチャーを開く", accelerator: "Option+Space", keys: ["⌥", "Space"], isDefault: true },
    { id: "clipboard", label: "クリップボード履歴", accelerator: "Ctrl+Option+C", keys: ["⌃", "⌥", "C"], isDefault: false },
  ],
  options: [
    {
      plugin: "clipboard",
      id: "maxEntries",
      label: "残す件数",
      value: 200,
      default: 200,
      choices: [
        { value: 50, label: "50 件" },
        { value: 200, label: "200 件" },
        { value: 500, label: "500 件" },
      ],
      note: "これより古い履歴は消えます。",
    },
  ],
  summary: "クリップボード履歴 3 件・1.2 KB",
  dir: "~/Library/Application Support/MiniLauncher",
};

// 注釈の画面に出す1枚。Retina の画面で 400×300 ポイントを撮ったもの。
export const SHOT: EditorShot = { id: "shot-1", url: "/plugin/screenshot/image/shot-1", width: 800, height: 600, scale: 2, token: 1 };

export const item = (id: string, extra: Partial<Item> = {}): Item => ({ plugin: "calc", id, title: id, ...extra });

export function createBackend() {
  const calls: { method: string; args: unknown[] }[] = [];
  const listeners = new Map<string, Set<(event: { data: unknown }) => void>>();
  const handlers: Handlers = {
    Views: () => [LAUNCHER, CLIPBOARD],
    Search: () => [],
    Preview: () => ({}),
    Run: () => {},
    Remove: () => {},
    Show: () => {},
    Hide: () => {},
    Settings: () => structuredClone(SETTINGS),
    SetOption: () => ({ applied: true, warning: "" }),
    SetShortcut: () => {},
    ResetShortcut: () => {},
    SuspendShortcuts: () => {},
    ResumeShortcuts: () => {},
    EditorShot: () => null,
    EditorReady: () => {},
    EditorClose: () => {},
  };
  const posts: Post[] = [];
  const aborted: Post[] = [];

  const backend = {
    calls,
    handlers,
    posts,
    aborted,
    // fetch への返事。Go は、画像をクリップボードに入れられたら 204 を、だめなら理由の文を返す。
    respond: (post: Post): Response | Promise<Response> =>
      post.method === "POST" && post.url === "/plugin/screenshot/copy"
        ? new Response(null, { status: 204 })
        : new Response("not found\n", { status: 404 }),
    // fetch の代わり。
    // 本物と同じく、やめる合図（signal）がもう出ていれば送らず、送っている途中で出たらそこで失敗にする。
    fetch(url: unknown, init: { method?: string; body?: unknown; signal?: AbortSignal | null } = {}) {
      const stopped = () => new DOMException("The operation was aborted.", "AbortError");
      const { signal } = init;
      if (signal?.aborted) return Promise.reject(stopped());
      const post = { url: String(url), method: init.method ?? "GET", body: init.body };
      posts.push(post);
      return new Promise<Response>((resolve, reject) => {
        signal?.addEventListener("abort", () => {
          aborted.push(post);
          reject(stopped());
        });
        // resolve に返事待ちの Promise をそのまま渡すと、そのあとの reject が効かない。返事が来てから渡す。
        Promise.resolve(backend.respond(post)).then(resolve, reject);
      });
    },
    // Call.ByName の代わり。"main.Service.Search" のような名前で呼ばれる。
    call(name: string, ...args: unknown[]) {
      const method = name.replace(/^main\.Service\./, "");
      calls.push({ method: name === method ? `?${name}` : method, args });
      const handler = (handlers as Record<string, (...args: any[]) => unknown>)[method];
      if (!handler) return Promise.reject(new Error(`unknown method ${name}`));
      return new Promise((resolve) => resolve(handler(...args)));
    },
    on(name: string, handler: (event: { data: unknown }) => void) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(handler);
      return () => listeners.get(name)!.delete(handler);
    },
    emit(name: string, data: unknown) {
      for (const handler of listeners.get(name) ?? []) handler({ data });
    },
    listening: (name: string) => listeners.get(name)?.size ?? 0,
    argsOf: (method: string) => calls.filter((c) => c.method === method).map((c) => c.args),
    forget: () => calls.splice(0),
  };
  return backend;
}

export type Backend = ReturnType<typeof createBackend>;

// 返事を好きなときに返すための約束。古い返事が遅れて届く場合を作るのに使う。
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
