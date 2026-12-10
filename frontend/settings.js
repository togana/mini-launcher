// 設定画面。
//
// 行は上から、ショートカット（ランチャーと、専用のタブを持つプラグイン）と、プラグインの
// 設定項目（クリップボード履歴に残す件数など）。どんな項目があるかは Go 側が決めていて、
// 値の検証と保存も Go 側（internal/hotkeys と各プラグイン）が行う。ここは表示とキー操作だけを受け持つ。
//
//   ショートカットの行: ↵ で「記録」を始め、押されたキーの組み合わせをそのまま登録する
//   設定項目の行:       ← → で隣の値に変える。失われるものがある変更は ↵ での確認を挟む

import { $, call, element, errorText, glyph, hint } from "./common.js";

const listEl = $("settings-list");
const noteEl = $("settings-note");
const amountEl = $("usage-amount");
const dirEl = $("usage-dir");
const hintsEl = $("hints");

const chevron = (direction) =>
  `<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${direction < 0 ? "M7.5 2.5 4 6l3.5 3.5" : "M4.5 2.5 8 6 4.5 9.5"}"/></svg>`;

const NOTE_SHORTCUT =
  "ほかのアプリや macOS が使っているキーと重なると、うまく動かないことがあります。\n" +
  "Spotlight の ⌘Space を使うときは、先にシステム設定でそちらのショートカットをオフにしてください。";
const NOTE_RECORDING = "割り当てたいキーを押してください。⌘ ⌃ ⌥ のいずれかと、英数字・Space・F1〜F20 を組み合わせます。";

let views = []; // 画面のビューの一覧（app.js から受け取る。行のアイコンと、Tab で戻る先の名前に使う）
let view = null; // Go の Settings() が返した内容。読み込み前と閉じたあとは null
let rows = []; // 画面の行（上から順）
let selected = 0;
let recording = null; // キーを記録中の行の id
let held = []; // 記録中に押されている修飾キー（表示用）
let pending = null; // { id, value, warning }: 失われるものがあるので確認を待っている変更
let notice = ""; // 直前の操作が断られた理由
let session = 0; // 開くたび・閉じるたびに増える番号。古い応答を捨てるために使う
let queue = Promise.resolve(); // Go への変更の依頼を、押された順に1つずつ送るための列
let lastMouse = "";
let mouseArmed = false;

// ---- 開く・閉じる ----

// open は設定画面に切り替わったときに呼ばれる。
export function open(currentViews) {
  views = currentViews;
  reset();
  renderHints();
  listEl.focus();
  enqueue(reload);
}

// close は設定画面を離れるとき・ウィンドウを閉じるときに呼ばれる。
// キーの記録中だった場合は、外していたショートカットを元に戻す。
export function close() {
  if (recording) enqueue(() => call("ResumeShortcuts"));
  reset();
}

function reset() {
  session++;
  view = null;
  rows = [];
  selected = 0;
  recording = pending = null;
  held = [];
  notice = "";
  mouseArmed = false;
  listEl.replaceChildren();
  listEl.removeAttribute("aria-activedescendant");
  noteEl.textContent = amountEl.textContent = dirEl.textContent = "";
  noteEl.dataset.tone = "";
}

// capturing は、キーを記録中（すべてのキー入力を受け取りたい状態）かどうか。
export const capturing = () => recording !== null;

// refresh は、プラグインの候補が増減したときに、保存量などの表示を更新する。
export function refresh() {
  if (view && !recording && !pending) enqueue(reload);
}

// enqueue は Go への依頼を列に並べる。前の依頼の返事を待ってから次を送るので、
// 「記録の開始 → 取り消し」のような続けての操作が、順番どおりに届く。
function enqueue(task) {
  queue = queue.then(task).catch((err) => console.error(err));
  return queue;
}

async function reload() {
  const mine = session;
  const next = await call("Settings");
  if (mine !== session) return; // 待っている間に閉じられた
  view = next;
  render();
}

// ---- 表示 ----

// buildRows は Go の Settings() の結果を、画面の行に直す。
function buildRows() {
  const shortcuts = view.shortcuts.map((s) => ({
    kind: "shortcut",
    id: s.id,
    label: s.label,
    glyph: views.find((v) => v.id === s.id)?.glyph, // そのショートカットで開くビューのアイコン
    keys: s.keys,
    isDefault: s.isDefault,
  }));
  const options = view.options.map((o) => ({
    kind: "choice",
    id: `${o.plugin}-${o.id}`,
    plugin: o.plugin,
    option: o.id,
    label: o.label,
    glyph: o.glyph,
    value: o.value,
    default: o.default,
    choices: o.choices, // ← → で動く順に並んでいる
    note: o.note,
    isDefault: o.value === o.default,
  }));
  return [...shortcuts, ...options];
}

function render() {
  if (!view) return;
  rows = buildRows();
  selected = Math.max(0, Math.min(selected, rows.length - 1));

  const children = [];
  rows.forEach((row, index) => {
    // ショートカットの行と、履歴の行のあいだに区切りを入れる。
    if (row.kind === "choice" && rows[index - 1]?.kind === "shortcut") {
      const divider = element("li", "divider");
      divider.setAttribute("role", "presentation");
      children.push(divider);
    }
    children.push(rowElement(row, index));
  });
  listEl.replaceChildren(...children);
  listEl.setAttribute("aria-activedescendant", "setting-" + rows[selected].id);

  renderNote();
  amountEl.textContent = view.summary;
  dirEl.textContent = view.dir;
  renderHints();
}

function rowElement(row, index) {
  const li = element("li", "row");
  li.id = "setting-" + row.id;
  li.dataset.index = index;
  li.setAttribute("role", "option");
  li.setAttribute("aria-selected", String(index === selected));
  const lead = element("span", "lead");
  if (row.glyph) lead.append(glyph(row.glyph));
  li.append(lead, element("span", "name", row.label), row.kind === "shortcut" ? shortcutValue(row) : choiceValue(row));
  return li;
}

function keycaps(keys) {
  const span = element("span", "keys");
  span.append(...keys.map((key) => element("kbd", "", key)));
  return span;
}

function shortcutValue(row) {
  const value = element("span", "value");
  if (recording !== row.id) {
    value.append(keycaps(row.keys));
    return value;
  }
  value.classList.add("recording");
  if (held.length > 0) value.append(keycaps(held));
  value.append(element("span", "prompt", held.length > 0 ? "＋ キー" : "キーを押してください"));
  return value;
}

function choiceValue(row) {
  const waiting = pending?.id === row.id;
  const shown = waiting ? pending.value : row.value;
  const value = element("span", waiting ? "value pending" : "value");
  value.append(stepButton(row, shown, -1), element("span", "amount", labelOf(row, shown)), stepButton(row, shown, 1));
  if (waiting) {
    const confirm = element("button", "confirm", "消して変更");
    confirm.type = "button";
    confirm.tabIndex = -1;
    value.append(confirm);
  }
  return value;
}

function stepButton(row, from, direction) {
  const button = element("button", "step");
  button.type = "button";
  button.tabIndex = -1;
  button.dataset.step = direction;
  button.disabled = neighbour(row, from, direction) === undefined;
  button.setAttribute("aria-label", direction < 0 ? "減らす" : "増やす");
  button.innerHTML = chevron(direction);
  return button;
}

// labelOf は値 value の書き方（"200 件" など）を返す。
const labelOf = (row, value) => row.choices.find((c) => c.value === value)?.label ?? String(value);

// neighbour は、選べる値のうち from の隣（direction が負なら手前）を返す。なければ undefined。
function neighbour(row, from, direction) {
  const index = row.choices.findIndex((c) => c.value === from);
  return index < 0 ? undefined : row.choices[index + direction]?.value;
}

function renderNote() {
  const row = rows[selected];
  let text = "";
  let warn = false;
  if (recording) {
    text = notice ? `${notice}\n別のキーを押すか、esc で取り消してください。` : NOTE_RECORDING;
    warn = notice !== "";
  } else if (pending) {
    text = pending.warning;
    warn = true;
  } else if (notice) {
    text = notice;
    warn = true;
  } else if (row.kind === "shortcut") {
    text = NOTE_SHORTCUT;
  } else {
    text = row.note ?? "";
  }
  noteEl.textContent = text;
  noteEl.dataset.tone = warn ? "warn" : "";
}

function renderHints() {
  const row = rows[selected];
  const hints = [];
  let escape = "閉じる";
  if (recording) {
    escape = "取り消し";
  } else if (pending) {
    hints.push(hint("↵", "消して変更"));
    escape = "取り消し";
  } else if (row) {
    hints.push(row.kind === "shortcut" ? hint("↵", "キーを変更") : hint("← →", "変更"));
    if (!row.isDefault) hints.push(hint("⌫", "既定に戻す"));
    if (views.length > 0) hints.push(hint("⇥", views[0].name));
  }
  const last = hint("esc", escape);
  last.className = "last";
  hintsEl.replaceChildren(...hints, last);
}

function select(index) {
  const next = Math.max(0, Math.min(index, rows.length - 1));
  if (next === selected) return;
  selected = next;
  pending = null;
  notice = "";
  render();
}

// ---- ショートカットの記録 ----

function startRecording(row) {
  recording = row.id;
  held = [];
  pending = null;
  notice = "";
  render();
  // 記録中は、いまのショートカットを押してもランチャーが開かないよう、一時的に外す。
  enqueue(() => call("SuspendShortcuts"));
}

function stopRecording() {
  recording = null;
  held = [];
  notice = "";
  render();
  enqueue(async () => {
    await call("ResumeShortcuts");
    await reload();
  });
}

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn", "FnLock", "Hyper", "Super", "OS", "AltGraph"]);
// 入力ソースを切り替えるキー（JIS キーボードの「英数」「かな」など）。記録中に押されても何もしない。
const INPUT_SOURCE_CODES = new Set(["Lang1", "Lang2", "KanaMode", "Convert", "NonConvert"]);

// modifiers は、押されている修飾キーを macOS の表示順（⌃ ⌥ ⇧ ⌘）で返す。
function modifiers(event) {
  const all = [
    [event.ctrlKey, "Ctrl", "⌃"],
    [event.altKey, "Option", "⌥"],
    [event.shiftKey, "Shift", "⇧"],
    [event.metaKey, "Cmd", "⌘"],
  ].filter(([down]) => down);
  return { names: all.map(([, name]) => name), symbols: all.map(([, , symbol]) => symbol) };
}

// keyName は押されたキーを、ショートカットの表記（"V", "1", "Space", "F5"）にする。
// ショートカットに使えないキーなら null。
function keyName(event) {
  const code = event.code ?? "";
  if (code.startsWith("Numpad")) return null; // テンキーの数字は、数字の段とは別のキー
  // いまのキーボード配列で、そのキーに刻印されている英数字。
  if (/^[a-z0-9]$/i.test(event.key)) return event.key.toUpperCase();
  // ⌥ や ⇧ を押していると key は記号になる（⌥V は「√」）ので、キーの位置から求める。
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
  if ((m = /^Digit([0-9])$/.exec(code))) return m[1];
  if (code === "Space") return "Space";
  if (/^F([1-9]|1[0-9]|20)$/.test(code)) return code;
  return null;
}

// record は記録中のキー入力を受け取る。組み合わせが決まったら Go に登録を頼む。
function record(event) {
  if (event.repeat) return;
  const mods = modifiers(event);
  if (MODIFIER_KEYS.has(event.key)) {
    held = mods.symbols; // 修飾キーだけ押された: 途中経過として表示する
    render();
    return;
  }
  if (event.key === "Escape" && mods.names.length === 0) {
    stopRecording();
    return;
  }
  if (INPUT_SOURCE_CODES.has(event.code)) return;
  // 使えないキーも、そのまま Go に渡して断ってもらう（理由の文面を1か所にまとめるため）。
  const accelerator = [...mods.names, keyName(event) ?? (event.code || event.key)].join("+");
  const id = recording;
  enqueue(async () => {
    if (recording !== id) return;
    try {
      await call("SetShortcut", id, accelerator);
    } catch (err) {
      if (recording !== id) return;
      notice = errorText(err); // 記録は続ける。別のキーを押してもらう
      held = [];
      render();
      return;
    }
    if (recording === id) stopRecording();
  });
}

// ---- 設定項目 ----

// step は選択中の行の値を、隣の値に変える。
function step(direction) {
  enqueue(async () => {
    const row = rows[selected];
    if (row?.kind !== "choice") return;
    const from = pending?.id === row.id ? pending.value : row.value;
    const to = neighbour(row, from, direction);
    if (to !== undefined) await setChoice(row, to, false);
  });
}

// setChoice は行の値を value に変える。失われるものがある変更は、confirmed が true のときだけ通る。
// そうでなければ Go は何も変えずに確認の文を返すので、確認待ち（pending）にする。
async function setChoice(row, value, confirmed) {
  const mine = session;
  notice = "";
  if (value === row.value) {
    pending = null; // 元の値に戻った
    render();
    return;
  }
  try {
    const result = await call("SetOption", row.plugin, row.option, value, confirmed);
    if (mine !== session) return;
    if (result.applied) {
      pending = null;
      await reload();
    } else {
      pending = { id: row.id, value, warning: result.warning };
      render();
    }
  } catch (err) {
    if (mine !== session) return;
    pending = null;
    notice = errorText(err);
    await reload();
  }
}

function confirmPending() {
  enqueue(async () => {
    const row = pending && rows.find((r) => r.id === pending.id);
    if (row) await setChoice(row, pending.value, true);
  });
}

// resetSelected は選択中の行を既定値に戻す。
function resetSelected() {
  enqueue(async () => {
    const mine = session;
    const row = rows[selected];
    if (!row || row.isDefault) return;
    if (row.kind === "choice") {
      await setChoice(row, row.default, false);
      return;
    }
    pending = null;
    try {
      await call("ResetShortcut", row.id);
      notice = "";
    } catch (err) {
      notice = errorText(err);
    }
    if (mine === session) await reload();
  });
}

// ---- キーとマウス ----

// keydown は設定画面でのキー入力を処理する。処理したら true を返す
// （false のとき、Esc と Tab は app.js が「閉じる」「アプリへ」として扱う）。
export function keydown(event) {
  if (recording) {
    record(event);
    return true;
  }
  if (!view) return false;

  const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const row = rows[selected];
  if (key === "ArrowDown" || (ctrlOnly && key === "n")) {
    select(selected + 1);
  } else if (key === "ArrowUp" || (ctrlOnly && key === "p")) {
    select(selected - 1);
  } else if (key === "ArrowLeft") {
    step(-1);
  } else if (key === "ArrowRight") {
    step(1);
  } else if (key === "Enter") {
    if (pending) confirmPending();
    else if (row.kind === "shortcut") startRecording(row);
  } else if (key === "Backspace" || key === "Delete") {
    resetSelected();
  } else if (key === "Escape" && pending) {
    pending = null;
    render();
  } else {
    return false;
  }
  return true;
}

// keyup は、記録中に修飾キーが離されたときの表示を更新する。
export function keyup(event) {
  if (recording && MODIFIER_KEYS.has(event.key)) {
    held = modifiers(event).symbols;
    render();
  }
}

// マウスを実際に動かしたときだけ、下にある行を選ぶ（一覧と同じ考え方）。
listEl.addEventListener("mousemove", (event) => {
  const position = `${event.screenX},${event.screenY}`;
  const moved = mouseArmed && position !== lastMouse;
  lastMouse = position;
  mouseArmed = true;
  const target = event.target.closest(".row");
  if (moved && target && !recording) select(Number(target.dataset.index));
});

listEl.addEventListener("click", (event) => {
  const target = event.target.closest(".row");
  if (!target || !view) return;
  const index = Number(target.dataset.index);
  if (recording) {
    // 記録中のクリックは取り消し。別の行をクリックした場合は、その行を選ぶところまで行う。
    const same = rows[index].id === recording;
    stopRecording();
    if (!same) select(index);
    return;
  }
  const stepButtonEl = event.target.closest(".step");
  const confirmEl = event.target.closest(".confirm");
  select(index);
  if (stepButtonEl) step(Number(stepButtonEl.dataset.step));
  else if (confirmEl) confirmPending();
  else if (rows[index].kind === "shortcut") startRecording(rows[index]);
});
