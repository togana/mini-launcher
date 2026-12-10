// MiniLauncher の画面。
//
// 表示とキー操作だけを受け持つ。何を一覧に出すか・選ばれたら何をするかは、すべて Go 側
// （internal/backend と、その先の plugins/）が決める。画面が知っているのは
// 「ビュー（タブ）」「行」「プレビュー」という共通の形だけで、どんなプラグインが
// 組み込まれているかは知らない。Go のメソッドは call("メソッド名", 引数...) で呼べる。
//
//   app.js       一覧を出すビュー（ランチャーと、専用のタブ）（このファイル）
//   settings.js  設定画面
//   common.js    両方で使う小さな道具

import { $, Events, GLYPH_SETTINGS, call, element, errorText, glyph, hint } from "./common.js";
import * as settings from "./settings.js";

const hideWindow = () => call("Hide").catch((err) => console.error(err));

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

// views は Go の Views() が返すビューの一覧。先頭がランチャーで、そのあとに
// 専用のタブを持つプラグインが並ぶ。起動時に1回読み込む。
let views = [];
const viewOf = (id) => views.find((view) => view.id === id);

let mode = "launcher"; // 表示中のビューの ID。設定画面のときは "settings"
let returnMode = "launcher"; // 設定画面から ⌘, で戻る先
let items = []; // いま表示している行（Go の Search() の結果）
let selected = 0; // 選択中の行
let searchSeq = 0; // 検索の通し番号。古い結果が後から届いても捨てるために使う
let searched = Promise.resolve(); // 最後に始めた検索が終わると解決する（↵ はこれを待ってから実行する）
let previewSeq = 0;
let closeSeq = 0; // 閉じる処理の通し番号。途中で開き直されたら、古い処理をやめるために使う
let blanked = false; // 閉じるために画面を空にしてから、次に開くまでの間は true（この間は一覧を描かない）
let openedAt = 0; // 最後に開いた時刻（performance.now()）
let ignoreNextMouseMove = true;
let lastMouse = "";
let flashTimer = 0; // flash のメッセージを消すタイマー
const previews = new Map(); // 行のキー → プレビューの中身（選び直したときに、すぐ出すための控え）

// 行を見分けるキー。どのプラグインの、どの候補か。
const keyOf = (item) => item && item.plugin + "\n" + item.id;

// ---- 表示 ----

// setMode は見た目をビュー next（または設定画面）に切り替える。中身の読み込みは showMode が行う。
function setMode(next) {
  mode = viewOf(next) || next === "settings" ? next : views[0].id;
  const view = viewOf(mode);
  document.body.dataset.mode = mode;
  document.body.dataset.preview = String(Boolean(view?.preview));
  for (const button of modesEl.children) {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }
  settingsButton.setAttribute("aria-pressed", String(mode === "settings"));
  glyphEl.replaceChildren(glyph(view ? view.glyph : GLYPH_SETTINGS, 22));
  clearTimeout(flashTimer);
  if (view) {
    queryEl.placeholder = view.placeholder;
    showHints();
  }
  // ホットキーの「同じビューを表示中なら閉じる」の判定がずれないよう、Go 側にも知らせる。
  call("ModeChanged", mode).catch((err) => console.error(err));
}

// nextView は Tab で移る先のビュー（step が -1 なら逆順）。
function nextView(step = 1) {
  const index = Math.max(0, views.findIndex((view) => view.id === mode));
  return views[(index + step + views.length) % views.length];
}

// showHints は下端のキー案内を出す（設定画面の案内は settings.js が出す）。
// ↵ で何が起きるかは、選択中の行を出したプラグインによって変わる。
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

// いまのモードでキー入力を受ける要素。設定画面には入力欄がないので、項目の一覧に持たせる。
const focusTarget = () => (mode === "settings" ? settingsListEl : queryEl);

// refresh は検索し直して一覧を描き直す。keep（keyOf の値）を渡すと、その行を選択したままにする。
function refresh(options) {
  searched = search(options).catch((err) => console.error(err));
  return searched;
}

async function search({ keep } = {}) {
  const view = viewOf(mode);
  if (!view) return; // 設定画面には検索する一覧がない
  // 閉じている間は描き直さない（履歴が増えた知らせなどが届いても）。空にしてから隠した画面に
  // 一覧を描くと、次に開いた瞬間にそれが一瞬見えてしまう。開くときには、どのみち読み込み直す。
  if (blanked) return;
  const seq = ++searchSeq;
  let result = [];
  try {
    result = (await call("Search", view.id, queryEl.value)) ?? [];
  } catch (err) {
    console.error(err);
  }
  if (seq !== searchSeq) return; // この後に打たれた文字の検索がすでに走っている

  items = result;
  listEl.replaceChildren(...items.map(row));
  const query = queryEl.value.trim();
  const message = items.length > 0 ? "" : query ? `「${query}」に一致するものはありません` : view.empty;
  emptyEl.textContent = message;
  emptyEl.hidden = !message;
  const kept = keep ? items.findIndex((item) => keyOf(item) === keep) : -1;
  select(kept >= 0 ? kept : 0);
}

// row は一覧の1行を作る。左端の絵は、アイコン画像・縮小画像・線画のうち、あるものを使う。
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
  img.onerror = () => img.remove(); // 読めなかったら枠ごと出さない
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

// preview は、プレビューつきのビューの右側に、選択中の行の中身を出す。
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
  // 中身が届くまでは、一覧に出ている1行を出しておく（空の欄が一瞬見えるのを防ぐ）。
  // 縮小画像のある行は画像が来るはずなので、文字は出さずに待つ。
  showPreview(item.thumb ? {} : { text: item.title }, item);
  try {
    const content = await call("Preview", item.plugin, item.id);
    previews.set(key, content);
    if (seq === previewSeq) showPreview(content, item);
  } catch {
    // 直前に消された場合など。仮の表示のままにしておく。
  }
}

function showPreview(content, item) {
  const when = item.time ? ago(item.time) : "";
  metaSourceEl.textContent = [content.left, when].filter(Boolean).join("、");
  metaSizeEl.textContent = content.right ?? "";

  if (content.image) {
    const img = image(content.image);
    img.hidden = true; // 読み込みが終わるまでは枠も出さない（空の枠が一瞬見えるのを防ぐ）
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

// ago は時刻（Go から届く "2026-12-10T09:00:00Z" の形）を「3分前」のように書く。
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

// flash は下端のキー案内の場所に、短いあいだメッセージを出す。
function flash(message) {
  hintsEl.textContent = message;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(showHints, 3000);
}

// ---- 操作 ----

// painted は、いまの画面が描画されるまで待つ（2フレーム）。
// ウィンドウが隠れていると描画が止まるので、待ち時間には上限をつける。
function painted() {
  return Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise((resolve) => setTimeout(resolve, 120)),
  ]);
}

// blank は画面を空にして、その状態が描画されるのを待つ。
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
  searchSeq++; // 進行中の検索の結果は捨てる
  items = [];
  listEl.replaceChildren();
  emptyEl.hidden = true;
  preview(undefined);
}

// closePanel は画面を空にしてからウィンドウを隠す。
async function closePanel() {
  const seq = ++closeSeq;
  await blank();
  if (seq === closeSeq) hideWindow();
}

// activate は行 item を実行して（アプリを開く・コピーするなど）、ウィンドウを閉じる。
async function activate(item) {
  if (!item) return;
  const seq = ++closeSeq;
  const typed = queryEl.value;
  const action = call("Run", item.plugin, item.id);
  action.catch(() => {}); // 失敗は下の await で受け取る
  await blank();
  try {
    await action;
  } catch (err) {
    if (seq !== closeSeq) return; // 待つ間に開き直された
    blanked = false; // 閉じないことになった
    if (!viewOf(mode)) return; // 待つ間に設定画面に移った
    // 失敗したら閉じずに、入力を戻してメッセージを出す。
    queryEl.value = typed;
    await refresh();
    flash(errorText(err));
    return;
  }
  if (seq === closeSeq) hideWindow();
}

// removeSelected は選択中の行を消す（消せるビューだけ）。消したあとは隣の行を選ぶ。
async function removeSelected() {
  const item = items[selected];
  if (!item || !viewOf(mode)?.removable) return;
  const neighbour = items[selected + 1] ?? items[selected - 1];
  try {
    await call("Remove", item.plugin, item.id);
  } catch (err) {
    console.error(err); // すでに消えていた場合など。一覧は読み込み直す
  }
  previews.delete(keyOf(item));
  await refresh({ keep: keyOf(neighbour) });
}

// showMode はビュー next（または設定画面）に切り替えて、中身を読み込み直す。
function showMode(next) {
  if (mode !== "settings") returnMode = mode;
  settings.close(); // 設定画面でキーの記録中だった場合は、ここで取り消される
  queryEl.value = "";
  setMode(next);
  if (mode === "settings") {
    clearResults(); // 戻ってきたときに、前の一覧が一瞬見えないように
    settings.open(views);
  } else {
    listEl.scrollTop = 0;
    refresh();
  }
  focusTarget().focus();
}

function switchMode(next) {
  if (next !== mode && !blanked) showMode(next); // 閉じている途中の切り替えは受けない
}

// toggleSettings は設定画面を開く。設定画面にいるときは、元のビューに戻る。
function toggleSettings() {
  switchMode(mode === "settings" ? returnMode : "settings");
}

// openPanel は Go 側がウィンドウを出す直前に呼ばれる。
function openPanel(next) {
  closeSeq++; // 閉じる途中だったら取り消す
  blanked = false;
  openedAt = performance.now();
  ignoreNextMouseMove = true;
  previews.clear();
  showMode(next);
}

// ---- キーとマウス ----

// ⌘, は macOS で設定を開くときの決まったキー。
const isSettingsKey = (event) =>
  event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && (event.key === "," || event.code === "Comma");

// settingsKeydown は設定画面でのキー入力を振り分ける。処理したら true を返す。
function settingsKeydown(event) {
  // キーの記録中は、⌘, や Esc も含めてすべてのキーを settings.js に渡す。
  if (!settings.capturing() && isSettingsKey(event)) toggleSettings();
  else if (settings.keydown(event)) return true;
  else if (event.key === "Escape") closePanel();
  else if (event.key === "Tab") switchMode(views[0].id);
  else return false;
  return true;
}

document.addEventListener("keydown", (event) => {
  if (mode === "settings") {
    if (settingsKeydown(event)) event.preventDefault();
    return;
  }
  if (!viewOf(mode)) return; // ビューの一覧を読み込む前

  // プレビューの文字を選んだあとは、フォーカスが入力欄から外れている。
  // ⌘C・⌘A などはその選択に効かせ、それ以外のキーは入力欄に戻してから受ける。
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
    // 打ち終えてすぐ ↵ を押しても、いまの入力に対する結果を実行する。検索の結果を待たないと、
    // 1文字前の結果（「1+23」と打ったのに、途中の「1+2」の答え）を実行してしまうことがある。
    searched.then(() => activate(items[selected]));
  } else if (key === "Tab") {
    switchMode(nextView(event.shiftKey ? -1 : 1).id);
  } else if (key === "Escape") {
    // 1回目は入力を消し、空の状態でもう一度押すと閉じる。
    if (queryEl.value) {
      queryEl.value = "";
      refresh();
    } else {
      closePanel();
    }
  } else if (ctrlOnly && key === "x" && viewOf(mode).removable) {
    removeSelected();
  } else {
    return; // それ以外は普通の文字入力
  }
  event.preventDefault();
});

document.addEventListener("keyup", (event) => settings.keyup(event));

queryEl.addEventListener("input", () => refresh());

// プレビューの文字の上か（そこだけはドラッグで選択できるようにする）。
const inPreviewText = (node) => node instanceof Node && Boolean(previewEl.querySelector("pre")?.contains(node));

// 何も選択していないか。
const nothingSelected = () => {
  const selection = window.getSelection();
  return !selection || selection.isCollapsed;
};

// 入力欄以外をクリックしてもフォーカスを移さない（常にそのまま打てるように）。
// プレビューの文字だけは例外で、選択を始められるようにする。
document.addEventListener("mousedown", (event) => {
  if (event.target !== queryEl && !inPreviewText(event.target)) event.preventDefault();
});

// プレビューをクリックしただけで何も選ばなかったときは、入力欄に戻す。
document.addEventListener("mouseup", () => {
  if (mode !== "settings" && document.activeElement !== queryEl && nothingSelected()) queryEl.focus();
});
window.addEventListener("focus", () => focusTarget().focus());

// 他のウィンドウをクリックするなどしてフォーカスを失ったら閉じる。
// 開いた直後だけは無視する（表示中のフォーカス移動で誤って閉じないように。
// 本当にフォーカスを失っていた場合は Go 側が少し遅れて隠す）。
window.addEventListener("blur", () => {
  if (performance.now() - openedAt > 150) closePanel();
});

// マウスを実際に動かしたときだけ、下にある行を選ぶ。
// ウィンドウがカーソルの下に現れただけ・スクロールで行が動いただけでは選択を変えない。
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
  activate(items[selected]); // クリックは、見えている行そのものを実行する
});

modesEl.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button) switchMode(button.dataset.mode);
});
settingsButton.addEventListener("click", toggleSettings);

// ---- 起動と、Go 側からの通知 ----

// ビューの一覧を読み込んで、切り替えのボタンを作る。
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

// ホットキーが押された・メニューから選ばれた（ev.data はビューの ID か "settings"）。
Events.On("show", async (ev) => {
  await ready;
  openPanel(ev.data);
});

// 表示中にもう一度ホットキーが押された。
Events.On("hide", () => closePanel());

// プラグインの候補が変わった（ev.data はプラグインの ID）。
// 履歴が増えた・消えた、起動直後のアプリ一覧づくりが終わった、など。
Events.On("changed", (ev) => {
  if (mode === "settings") {
    settings.refresh(); // 保存している件数などの表示を更新する
    return;
  }
  // 表示中のビューに関係する変化だけ読み込み直す。専用のタブを持つプラグインの変化はそのタブに、
  // それ以外のプラグインの変化はランチャーに関係する。
  const affected = viewOf(ev.data) ? ev.data : views[0]?.id;
  if (mode === affected) refresh({ keep: keyOf(items[selected]) });
});
