// キーの記録で使う、キーボードイベントの読み方。
export const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn", "FnLock", "Hyper", "Super", "OS", "AltGraph"]);
export const INPUT_SOURCE_CODES = new Set(["Lang1", "Lang2", "KanaMode", "Convert", "NonConvert"]);

export function modifiers(event: KeyboardEvent) {
  const all = (
    [
      [event.ctrlKey, "Ctrl", "⌃"],
      [event.altKey, "Option", "⌥"],
      [event.shiftKey, "Shift", "⇧"],
      [event.metaKey, "Cmd", "⌘"],
    ] as const
  ).filter(([down]) => down);
  return { names: all.map(([, n]) => n), symbols: all.map(([, , symbol]) => symbol) };
}

export function keyName(event: KeyboardEvent) {
  const code = event.code ?? "";
  if (code.startsWith("Numpad")) return null;
  if (/^[a-z0-9]$/i.test(event.key)) return event.key.toUpperCase();
  // ⌥ や ⇧ を押していると key は記号になる（⌥V は「√」）ので、キーの位置から求める。
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
  if ((m = /^Digit([0-9])$/.exec(code))) return m[1];
  if (code === "Space") return "Space";
  if (/^F([1-9]|1[0-9]|20)$/.test(code)) return code;
  return null;
}
