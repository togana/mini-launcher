import { beforeEach, expect, test, vi } from "vitest";
import { fakeCanvas } from "./test/canvas";
import { backend } from "./test/setup";

// main.go は、注釈のウィンドウの URL に ?window=editor を付ける。同じ画面のコードが、それを見て出し分ける。
beforeEach(() => {
  vi.resetModules();
  fakeCanvas();
  document.body.innerHTML = '<div id="root"></div>';
});

test("?window=editor の付いたウィンドウには、注釈の画面を出す", async () => {
  history.replaceState(null, "", "/?window=editor");

  await import("./main");

  await vi.waitFor(() => expect(backend.argsOf("EditorShot")).toHaveLength(1));
  expect(document.querySelector("#toolbar")).not.toBeNull();
  expect(document.querySelector("#query")).toBeNull();
  expect(backend.argsOf("Views")).toHaveLength(0);
});

test("付いていないウィンドウには、ランチャーを出す", async () => {
  history.replaceState(null, "", "/");

  await import("./main");

  await vi.waitFor(() => expect(backend.argsOf("Views")).toHaveLength(1));
  expect(document.querySelector("#query")).not.toBeNull();
  expect(document.querySelector("#toolbar")).toBeNull();
  expect(backend.argsOf("EditorShot")).toHaveLength(0);
});
