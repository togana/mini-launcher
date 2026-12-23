import { expect, test } from "vitest";
import page from "../../../assets/update-window.html?raw";

// 更新の窓（assets/update-window.html）を開き、アプリからの知らせを送れるようにする。
function openWindow() {
  const parsed = new DOMParser().parseFromString(page, "text/html");
  const script = parsed.querySelector("script")!;
  script.remove();
  document.body.innerHTML = parsed.body.innerHTML;
  const handlers = new Map<string, (event: { data: unknown }) => void>();
  const wails = { Events: { On: (name: string, handler: (event: { data: unknown }) => void) => handlers.set(name, handler), Emit() {} } };
  new Function("window", script.textContent!)({ wails, _wails: { invoke() {} } });
  return {
    send: (name: string, data?: unknown) => handlers.get(`wails:updater:${name}`)!({ data }),
    notes: document.getElementById("notes")!,
  };
}

test.each(["available", "ready"])("リリースノートのリンクは、押せない文字と URL で出す（%s）", (state) => {
  const { send, notes } = openWindow();
  const link = "[**直し**](https://example.com/a?b=1&c=2)";
  send("update-available", { version: "2026.1224.0", notes: `# ${link}\n\n${link}\n\n* ${link} by @x\n\n1. ${link}\n\n| ${link} |\n| --- |\n| ${link} |` });
  if (state === "ready") send("update-ready");
  expect(document.getElementById("root")!.dataset.state).toBe(state);
  expect(notes.querySelector("a, [href], [onclick]")).toBeNull();
  expect(notes.textContent!.split("直し（https://example.com/a?b=1&c=2）")).toHaveLength(7);
  expect(notes.querySelectorAll("strong")).toHaveLength(6);
});
