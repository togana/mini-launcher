import type { Choice, SettingsView, View } from "../../api/wails";

// 設定画面の1行。ショートカットとプラグインの設定項目を、同じ形の行に並べる。
export type ShortcutRow = { kind: "shortcut"; id: string; label: string; glyph?: string; keys: string[]; isDefault: boolean };
export type ChoiceRow = {
  kind: "choice";
  id: string;
  plugin: string;
  option: string;
  label: string;
  glyph?: string;
  value: number;
  default: number;
  choices: Choice[];
  note?: string;
  isDefault: boolean;
};
export type Row = ShortcutRow | ChoiceRow;

export function buildRows(view: SettingsView | null, views: View[]): Row[] {
  if (!view) return [];
  const shortcuts: Row[] = view.shortcuts.map((s) => ({
    kind: "shortcut",
    id: s.id,
    label: s.label,
    glyph: s.glyph ?? views.find((v) => v.id === s.id)?.glyph,
    keys: s.keys,
    isDefault: s.isDefault,
  }));
  const options: Row[] = view.options.map((o) => ({
    kind: "choice",
    id: `${o.plugin}-${o.id}`,
    plugin: o.plugin,
    option: o.id,
    label: o.label,
    glyph: o.glyph,
    value: o.value,
    default: o.default,
    choices: o.choices,
    note: o.note,
    isDefault: o.value === o.default,
  }));
  return [...shortcuts, ...options];
}

export const labelOf = (row: ChoiceRow, value: number) => row.choices.find((c) => c.value === value)?.label ?? String(value);

export function neighbour(row: ChoiceRow, from: number, direction: number) {
  const index = row.choices.findIndex((c) => c.value === from);
  return index < 0 ? undefined : row.choices[index + direction]?.value;
}
