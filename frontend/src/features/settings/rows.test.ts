import { expect, test } from "vitest";
import { CLIPBOARD, LAUNCHER, SETTINGS } from "../../test/backend";
import { buildRows, labelOf, neighbour, type ChoiceRow } from "./rows";

const count = () => buildRows(SETTINGS, [LAUNCHER, CLIPBOARD])[2] as ChoiceRow;

test("設定を読み込む前は行がない", () => {
  expect(buildRows(null, [LAUNCHER])).toEqual([]);
});

test("ショートカット、設定項目の順に行にする", () => {
  expect(buildRows(SETTINGS, [LAUNCHER])).toEqual([
    { kind: "shortcut", id: "launcher", label: "ランチャーを開く", glyph: "M1 1", keys: ["⌥", "Space"], isDefault: true },
    { kind: "shortcut", id: "clipboard", label: "クリップボード履歴", glyph: undefined, keys: ["⌃", "⌥", "C"], isDefault: false },
    {
      kind: "choice",
      id: "clipboard-maxEntries",
      plugin: "clipboard",
      option: "maxEntries",
      label: "残す件数",
      glyph: undefined,
      value: 200,
      default: 200,
      choices: SETTINGS.options[0].choices,
      note: "これより古い履歴は消えます。",
      isDefault: true,
    },
  ]);
});

test("ショートカットが自分の記号を持っていれば、ビューの記号より優先する", () => {
  const view = { ...SETTINGS, shortcuts: [{ ...SETTINGS.shortcuts[0], glyph: "M7 7" }] };

  expect(buildRows(view, [LAUNCHER])[0].glyph).toBe("M7 7");
});

test("既定と違う値の項目は、既定でないとわかる", () => {
  const changed = { ...SETTINGS, options: [{ ...SETTINGS.options[0], value: 50 }] };

  expect(buildRows(changed, [])[2].isDefault).toBe(false);
});

test("値の名前。選択肢にない値は数字のまま出す", () => {
  expect(labelOf(count(), 500)).toBe("500 件");
  expect(labelOf(count(), 123)).toBe("123");
});

test("隣の値。端の先と、選択肢にない値からは進めない", () => {
  expect(neighbour(count(), 200, 1)).toBe(500);
  expect(neighbour(count(), 200, -1)).toBe(50);
  expect(neighbour(count(), 500, 1)).toBeUndefined();
  expect(neighbour(count(), 50, -1)).toBeUndefined();
  expect(neighbour(count(), 123, 1)).toBeUndefined();
});
