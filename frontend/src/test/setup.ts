import { afterEach, beforeEach, vi } from "vitest";
import { createBackend, type Backend } from "./backend";

// テストごとに新しい Go の代わりを用意する。画面は @wailsio/runtime 越しにこれを呼ぶ。
export let backend: Backend;

vi.mock("@wailsio/runtime", () => ({
  Call: { ByName: (name: string, ...args: unknown[]) => backend.call(name, ...args) },
  Events: { On: (name: string, handler: (event: { data: unknown }) => void) => backend.on(name, handler) },
}));

vi.stubGlobal("fetch", (url: unknown, init?: { method?: string; body?: unknown }) => backend.fetch(url, init));

beforeEach(() => {
  backend = createBackend();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
