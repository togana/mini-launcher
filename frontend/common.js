// app.js と settings.js の両方で使う小さな道具。

import { Call, Events } from "/wails/runtime.js";

export { Events };

// call は Go 側のメソッド（internal/backend/backend.go）を呼ぶ。
export const call = (method, ...args) => Call.ByName("main.Service." + method, ...args);

export const $ = (id) => document.getElementById(id);

export function element(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

// glyph は線画のアイコンを作る。
// path は SVG の path の d 属性（24×24 の枠に、太さ 2 の線で描く）。プラグインが Go 側で指定する。
export function glyph(path, size = 18) {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  const attributes = {
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 2,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  };
  for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
  const shape = document.createElementNS(svgNS, "path");
  shape.setAttribute("d", path ?? "");
  svg.append(shape);
  return svg;
}

// 設定画面のアイコン（つまみが3本並んだ形）。
export const GLYPH_SETTINGS =
  "M4 7h9.5M18.5 7H20M4 12h1.5M10.5 12H20M4 17h7.5M16.5 17H20" +
  "M18.5 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" +
  "M10.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" +
  "M16.5 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z";

// hint は下端のキー案内の1項目（キーと説明）を作る。
export function hint(key, label) {
  const span = document.createElement("span");
  const kbd = document.createElement("kbd");
  kbd.textContent = key;
  span.append(kbd, label);
  return span;
}

// errorText は Go から返ってきたエラーを、画面に出す文にする。
export const errorText = (err) => err?.message ?? String(err);
