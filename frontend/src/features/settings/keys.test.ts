import { expect, test } from "vitest";
import { keyName, modifiers } from "./keys";

const event = (init: Partial<KeyboardEvent>) => init as KeyboardEvent;

test("修飾キーは ⌃ ⌥ ⇧ ⌘ の順に並べる", () => {
  expect(modifiers(event({ metaKey: true, shiftKey: true, altKey: true, ctrlKey: true }))).toEqual({
    names: ["Ctrl", "Option", "Shift", "Cmd"],
    symbols: ["⌃", "⌥", "⇧", "⌘"],
  });
  expect(modifiers(event({ metaKey: true, ctrlKey: true }))).toEqual({ names: ["Ctrl", "Cmd"], symbols: ["⌃", "⌘"] });
  expect(modifiers(event({}))).toEqual({ names: [], symbols: [] });
});

test.each([
  [{ key: "v", code: "KeyV" }, "V"],
  [{ key: "7", code: "Digit7" }, "7"],
  // ⌥ や ⇧ を押していると key は記号になるので、キーの位置から求める。
  [{ key: "√", code: "KeyV" }, "V"],
  [{ key: "&", code: "Digit7" }, "7"],
  [{ key: " ", code: "Space" }, "Space"],
  [{ key: "F1", code: "F1" }, "F1"],
  [{ key: "F20", code: "F20" }, "F20"],
  [{ key: "F21", code: "F21" }, null],
  [{ key: "1", code: "Numpad1" }, null],
  [{ key: ",", code: "Comma" }, null],
  [{ key: "Tab", code: "Tab" }, null],
  [{ key: "a" }, "A"],
])("%o のキー名は %s", (init, name) => {
  expect(keyName(event(init))).toBe(name);
});
