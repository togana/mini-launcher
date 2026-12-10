import { $, Events, GLYPH_SETTINGS, call, element, errorText, glyph, hint } from "./common.js";
import * as settings from "./settings.js";

const SETTINGS = "settings";

// Go が "show" のたびに渡す番号。閉じるときに添えて、そのあと開き直していたら Go が隠さないようにする。
let openToken = 0;
const hideWindow = (token) => call("Hide", token).catch((err) => console.error(err));

const queryEl = $("query");
const glyphEl = $("glyph");
const modesEl = $("modes");
const listEl = $("list");
const settingsListEl = $("settings-list");
const settingsButton = $("settings-button");
const emptyEl = $("empty");
const previewEl = $("preview-body");
const metaSourceEl = $("meta-source");
const metaSizeEl = $("meta-size");
const hintsEl = $("hints");

let views = [];
const viewOf = (id) => views.find((view) => view.id === id);

let mode = "launcher";
let returnMode = "launcher";
let items = [];
let selected = 0;
let searchSeq = 0;
let searched = Promise.resolve();
let previewSeq = 0;
let closeSeq = 0;
let blanked = false;
let openedAt = 0;
let ignoreNextMouseMove = true;
let lastMouse = "";
let flashTimer = 0;
const previews = new Map();

const keyOf = (item) => item && item.plugin + "\n" + item.id;

function setMode(next) {
  mode = viewOf(next) || next === SETTINGS ? next : views[0].id;
  const view = viewOf(mode);
  document.body.dataset.mode = mode;
  document.body.dataset.preview = String(Boolean(view?.preview));
  for (const button of modesEl.children) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
  settingsButton.setAttribute("aria-pressed", String(mode === SETTINGS));
  glyphEl.replaceChildren(glyph(view ? view.glyph : GLYPH_SETTINGS, 22));
  clearTimeout(flashTimer);
  if (view) {
    queryEl.placeholder = view.placeholder;
    showHints();
  }
}

function nextView(step = 1) {
  const index = Math.max(0, views.findIndex((view) => view.id === mode));
  return views[(index + step + views.length) % views.length];
}

function showHints() {
  const view = viewOf(mode);
  if (!view) return;
  const item = items[selected];
  const hints = [];
  if (item) hints.push(hint("↵", item.action || "実行"));
  if (item && view.removable) hints.push(hint("⌃X", "削除"));
  if (views.length > 1) hints.push(hint("⇥", nextView().name));
  hints.push(hint("⌘,", "設定"));
  const close = hint("esc", "閉じる");
  close.className = "last";
  hintsEl.replaceChildren(...hints, close);
}

const focusTarget = () => (mode === SETTINGS ? settingsListEl : queryEl);

function refresh(options) {
  searched = search(options).catch((err) => console.error(err));
  return searched;
}

async function search({ keep } = {}) {
  const view = viewOf(mode);
  if (!view) return;
  if (blanked) return;
  const seq = ++searchSeq;
  let result = [];
  try {
    result = (await call("Search", view.id, queryEl.value)) ?? [];
  } catch (err) {
    console.error(err);
  }
  if (seq !== searchSeq) return;

  items = result;
  listEl.replaceChildren(...items.map(row));
  const query = queryEl.value.trim();
  const message = items.length > 0 ? "" : query ? `「${query}」に一致するものはありません` : view.empty;
  emptyEl.textContent = message;
  emptyEl.hidden = !message;
  const kept = keep ? items.findIndex((item) => keyOf(item) === keep) : -1;
  select(kept >= 0 ? kept : 0);
}

function row(item, index) {
  const li = element("li", "row");
  li.id = "row-" + index;
  li.dataset.index = index;
  li.setAttribute("role", "option");

  const lead = element("span", "lead");
  if (item.icon) lead.append(image(item.icon));
  else if (item.thumb) lead.append(image(item.thumb, "thumb"));
  else if (item.glyph) lead.append(glyph(item.glyph));
  li.append(lead, element("span", "name", item.title));
  if (item.subtitle) li.append(element("span", "sub", item.subtitle));
  if (item.time) li.append(element("time", "when", ago(item.time)));
  return li;
}

function image(src, className = "") {
  const img = new Image();
  img.alt = "";
  img.className = className;
  img.draggable = false;
  img.decoding = "async";
  img.onerror = () => img.remove();
  img.src = src;
  return img;
}

function select(index, { scroll = true } = {}) {
  selected = Math.max(0, Math.min(index, items.length - 1));
  const rows = listEl.children;
  for (let i = 0; i < rows.length; i++) {
    rows[i].setAttribute("aria-selected", String(i === selected));
  }
  const current = rows[selected];
  if (current) {
    queryEl.setAttribute("aria-activedescendant", current.id);
    if (scroll) current.scrollIntoView({ block: "nearest" });
  } else {
    queryEl.removeAttribute("aria-activedescendant");
  }
  showHints();
  preview(items[selected]);
}

async function preview(item) {
  const seq = ++previewSeq;
  if (!item || !viewOf(mode)?.preview) {
    previewEl.className = "";
    previewEl.replaceChildren();
    metaSourceEl.textContent = metaSizeEl.textContent = "";
    return;
  }
  const key = keyOf(item);
  if (previews.has(key)) {
    showPreview(previews.get(key), item);
    return;
  }
  showPreview(item.thumb ? {} : { text: item.title }, item);
  try {
    const content = await call("Preview", item.plugin, item.id);
    previews.set(key, content);
    if (seq === previewSeq) showPreview(content, item);
  } catch {
  }
}

function showPreview(content, item) {
  const when = item.time ? ago(item.time) : "";
  metaSourceEl.textContent = [content.left, when].filter(Boolean).join("、");
  metaSizeEl.textContent = content.right ?? "";

  if (content.image) {
    const img = image(content.image);
    img.hidden = true;
    img.decode().then(() => (img.hidden = false), () => {});
    previewEl.className = "image";
    previewEl.replaceChildren(img);
    return;
  }
  previewEl.className = "";
  if (content.text === undefined) {
    previewEl.replaceChildren();
    return;
  }
  const pre = document.createElement("pre");
  pre.textContent = content.text;
  previewEl.replaceChildren(pre);
  previewEl.scrollTop = 0;
}

function ago(time) {
  const then = Date.parse(time);
  const seconds = Math.max(0, (Date.now() - then) / 1000);
  if (seconds < 60) return "たった今";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}時間前`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}日前`;
  const date = new Date(then);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function flash(message) {
  hintsEl.textContent = message;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(showHints, 3000);
}

// ウィンドウが隠れていると描画が止まるので、待ち時間には上限をつける。
function painted() {
  return Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise((resolve) => setTimeout(resolve, 120)),
  ]);
}

// WebView は隠れている間は描き直さない。そのため空にしてから閉じないと、
// 次に開いた瞬間に前回の検索結果が一瞬見えてしまう。
async function blank() {
  blanked = true;
  queryEl.value = "";
  clearResults();
  settings.close();
  await painted();
}

function clearResults() {
  searchSeq++;
  items = [];
  listEl.replaceChildren();
  emptyEl.hidden = true;
  preview(undefined);
}

async function closePanel() {
  const seq = ++closeSeq;
  const token = openToken;
  await blank();
  if (seq === closeSeq) hideWindow(token);
}

async function activate(item) {
  if (!item) return;
  const seq = ++closeSeq;
  const token = openToken;
  const typed = queryEl.value;
  const action = call("Run", item.plugin, item.id, item.data ?? "");
  action.catch(() => {});
  await blank();
  try {
    await action;
  } catch (err) {
    if (seq !== closeSeq) return;
    blanked = false;
    if (!viewOf(mode)) return;
    queryEl.value = typed;
    await refresh({ keep: keyOf(item) });
    flash(errorText(err));
    return;
  }
  if (seq === closeSeq) hideWindow(token);
}

async function removeSelected() {
  const item = items[selected];
  if (!item || !viewOf(mode)?.removable) return;
  const neighbour = items[selected + 1] ?? items[selected - 1];
  try {
    await call("Remove", item.plugin, item.id);
  } catch (err) {
    console.error(err);
  }
  previews.delete(keyOf(item));
  await refresh({ keep: keyOf(neighbour) });
}

function showMode(next) {
  if (mode !== SETTINGS) returnMode = mode;
  settings.close();
  queryEl.value = "";
  setMode(next);
  if (mode === SETTINGS) {
    clearResults();
    settings.open(views);
  } else {
    listEl.scrollTop = 0;
    refresh();
  }
  focusTarget().focus();
}

function switchMode(next) {
  if (next !== mode && !blanked) showMode(next);
}

function toggleSettings() {
  switchMode(mode === SETTINGS ? returnMode : SETTINGS);
}

function openPanel(next) {
  closeSeq++;
  blanked = false;
  openedAt = performance.now();
  ignoreNextMouseMove = true;
  previews.clear();
  showMode(next);
}

const isSettingsKey = (event) =>
  event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (event.key === "," || event.code === "Comma");

function settingsKeydown(event) {
  if (!settings.capturing() && isSettingsKey(event)) toggleSettings();
  else if (settings.keydown(event)) return true;
  else if (event.key === "Escape") closePanel();
  else if (event.key === "Tab") switchMode(views[0].id);
  else return false;
  return true;
}

document.addEventListener("keydown", (event) => {
  if (mode === SETTINGS) {
    if (settingsKeydown(event)) event.preventDefault();
    return;
  }
  if (!viewOf(mode)) return;

  if (document.activeElement !== queryEl && !event.metaKey) queryEl.focus();

  // 日本語入力の変換中は、Enter・矢印・Esc を IME に任せる。
  // WebKit は確定の Enter で isComposing が false になるため keyCode 229 も見る。
  if (event.isComposing || event.keyCode === 229) return;

  const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (isSettingsKey(event)) {
    toggleSettings();
  } else if (key === "ArrowDown" || (ctrlOnly && key === "n")) {
    select(selected + 1);
  } else if (key === "ArrowUp" || (ctrlOnly && key === "p")) {
    select(selected - 1);
  } else if (key === "Enter") {
    searched.then(() => activate(items[selected]));
  } else if (key === "Tab") {
    switchMode(nextView(event.shiftKey ? -1 : 1).id);
  } else if (key === "Escape") {
    if (queryEl.value) {
      queryEl.value = "";
      refresh();
    } else {
      closePanel();
    }
  } else if (ctrlOnly && key === "x" && viewOf(mode).removable) {
    removeSelected();
  } else {
    return;
  }
  event.preventDefault();
});

document.addEventListener("keyup", (event) => settings.keyup(event));

queryEl.addEventListener("input", () => refresh());

const inPreviewText = (node) => node instanceof Node && Boolean(previewEl.querySelector("pre")?.contains(node));

const nothingSelected = () => {
  const selection = window.getSelection();
  return !selection || selection.isCollapsed;
};

document.addEventListener("mousedown", (event) => {
  if (event.target !== queryEl && !inPreviewText(event.target)) event.preventDefault();
});

document.addEventListener("mouseup", () => {
  if (mode !== SETTINGS && document.activeElement !== queryEl && nothingSelected()) queryEl.focus();
});
window.addEventListener("focus", () => focusTarget().focus());

window.addEventListener("blur", () => {
  if (performance.now() - openedAt > 150) closePanel();
});

listEl.addEventListener("mousemove", (event) => {
  const position = `${event.screenX},${event.screenY}`;
  const moved = position !== lastMouse && !ignoreNextMouseMove;
  lastMouse = position;
  ignoreNextMouseMove = false;
  const target = event.target.closest(".row");
  if (moved && target && Number(target.dataset.index) !== selected) {
    select(Number(target.dataset.index), { scroll: false });
  }
});

listEl.addEventListener("click", (event) => {
  const target = event.target.closest(".row");
  if (!target) return;
  select(Number(target.dataset.index), { scroll: false });
  activate(items[selected]);
});

modesEl.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button) switchMode(button.dataset.mode);
});
settingsButton.addEventListener("click", toggleSettings);

const ready = (async () => {
  views = await call("Views");
  modesEl.replaceChildren(
    ...views.map((view) => {
      const button = element("button", "", view.name);
      button.type = "button";
      button.dataset.mode = view.id;
      button.tabIndex = -1;
      return button;
    }),
  );
  returnMode = views[0].id;
  setMode(views[0].id);
  await refresh();
})().catch((err) => console.error(err));

Events.On("show", async (ev) => {
  await ready;
  openToken = ev.data.token;
  openPanel(ev.data.view);
});

// 開いているときにショートカットが押された。同じビューなら閉じ、ほかのビューなら Go に出し直してもらう。
Events.On("toggle", async (ev) => {
  await ready;
  if (!blanked && mode === ev.data) closePanel();
  else call("Show", ev.data).catch((err) => console.error(err));
});

Events.On("changed", (ev) => {
  if (mode === SETTINGS) {
    settings.refresh();
    return;
  }
  if (mode !== ev.data) return;
  // 同じ行でも中身（コピー元のアプリなど）が変わっていることがあるので、プレビューは取り直す。
  previews.clear();
  refresh({ keep: keyOf(items[selected]) });
});
