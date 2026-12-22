import { createSignal, flush } from "solid-js";
import { api, errorText, type Item, type PreviewContent, type View } from "../../api/wails";
import { createPointer } from "../../ui/input";

// プレビューに出しているもの。どの行のものかも持つ。
export type Shown = { content: PreviewContent; item: Item };

export const keyOf = (item?: Item) => item && item.plugin + "\n" + item.id;
export const rowId = (index: number) => "row-" + index;

// 一覧を出すビュー（ランチャーと履歴）の状態と操作。どのビューを出しているかと、
// 検索欄の文字と、閉じかけているかどうかは、呼び出し側から受け取る。
export function createLauncher(options: { view: () => View | undefined; query: () => string; blanked: () => boolean }) {
  const [items, setItems] = createSignal<Item[]>([]);
  const [selected, setSelected] = createSignal(0);
  const [empty, setEmpty] = createSignal("");
  const [flashText, setFlashText] = createSignal("");
  const [shown, setShown] = createSignal<Shown | null>(null);
  // 行は使い回すので、「3分前」などは検索し直した時刻で書き直す。
  const [searchedAt, setSearchedAt] = createSignal(Date.now());

  let searchSeq = 0;
  let previewSeq = 0;
  let flashTimer = 0;
  // 最後に検索を頼んだ文字と、出ている一覧がどの文字の結果か。ビューを替えたり開き直したりしたら、どちらも null。
  let asked: string | null = null;
  let shownFor: string | null = null;
  // 結果が届くのを待っている ↵。待つ間に文字かビューが替わるか、閉じるか、開き直したら、やめる。
  let entered: ((item?: Item) => void) | null = null;
  // 開くか、ビューを替えるか、閉じるたびに進む。
  let visit = 0;
  // ⌃X を押した行。消せなかったら外す。
  const removed = new Set<string>();
  let previewBody: HTMLElement | undefined;
  let previews = new Map<string, PreviewContent>();
  const pointer = createPointer();

  const current = () => items()[selected()];

  function clearFlash() {
    clearTimeout(flashTimer);
    setFlashText("");
  }

  function flash(message: string) {
    setFlashText(message);
    clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => setFlashText(""), 3000);
  }

  // 利用者が行を選んだ。
  function select(index: number, scroll = true) {
    clearFlash();
    show(index, scroll);
  }

  function show(index: number, scroll = true) {
    const next = Math.max(0, Math.min(index, items().length - 1));
    setSelected(next);
    flush();
    if (scroll) document.getElementById(rowId(next))?.scrollIntoView({ block: "nearest" });
    preview(items()[next]);
  }

  function preview(item?: Item) {
    const seq = ++previewSeq;
    if (!item || !options.view()?.preview) {
      setShown(null);
      return;
    }
    const key = keyOf(item)!;
    // 待つ間に忘れることになったら、届いた中身は、新しいほうには覚えない。
    const memory = previews;
    const cached = memory.get(key);
    if (cached) {
      showPreview(cached, item);
      return;
    }
    showPreview(item.thumb ? {} : { text: item.title }, item);
    api.preview(item.plugin, item.id).then(
      (content) => {
        memory.set(key, content);
        if (seq === previewSeq) showPreview(content, item);
      },
      () => {},
    );
  }

  function forgetPreviews() {
    previews = new Map();
  }

  function showPreview(content: PreviewContent, item: Item) {
    setShown({ content, item });
    flush();
    if (previewBody && !content.image && content.text !== undefined) previewBody.scrollTop = 0;
  }

  // 新しい一覧で選ぶ行。同じ文字で検索し直しただけなら、いま選んでいる行のまま。
  function pick(result: Item[], keep?: string) {
    const find = (key?: string) => result.findIndex((item) => keyOf(item) === key);
    const kept = find(keep);
    if (kept >= 0 || !keep || !removed.has(keep)) return Math.max(kept, 0);
    // 消した行なら、下の、なければ上の、いちばん近い残っている行にする。
    const at = selected();
    const near = [...items().slice(at + 1), ...items().slice(0, at).reverse()];
    return Math.max(near.map((item) => find(keyOf(item))).find((i) => i >= 0) ?? 0, 0);
  }

  // keep は、一覧を空にしたあとで、選んでおく行を戻すときに渡す。
  async function search(keep?: string) {
    const view = options.view();
    if (!view || options.blanked()) return;
    const typed = options.query();
    if (typed !== asked) {
      asked = typed;
      entered = null;
      clearFlash();
    }
    const seq = ++searchSeq;
    let result: Item[] = [];
    let failure = "";
    try {
      result = (await api.search(view.id, typed)) ?? [];
    } catch (err) {
      console.error(err);
      failure = errorText(err);
    }
    if (seq !== searchSeq) return;
    const query = typed.trim();
    const message = () => {
      // 失敗を「一致なし」や「まだありません」と同じ文言にすると、あるはずのものが無いように見える。
      if (failure) return `検索できませんでした（${failure}）`;
      if (result.length > 0) return "";
      return query ? `「${query}」に一致するものはありません` : view.empty;
    };
    const next = pick(result, keep ?? (shownFor === typed ? keyOf(current()) : undefined));
    shownFor = typed;
    setItems(result);
    setSearchedAt(Date.now());
    setEmpty(message());
    flush();
    show(next);
    const run = entered;
    entered = null;
    run?.(current());
  }

  const refresh = (keep?: string) => search(keep).catch((err) => console.error(err));

  // ビューを替えたか、開き直したので、次の結果では先頭を選ぶ。
  function restart() {
    visit++;
    asked = shownFor = entered = null;
    clearFlash();
  }

  function clear() {
    restart();
    searchSeq++;
    setItems([]);
    setEmpty("");
    flush();
    preview(undefined);
  }

  async function remove() {
    const item = current();
    const view = options.view();
    // ビューを替えて結果がまだなら、出ているのは前のビューの行。
    if (!item || !view?.removable || shownFor === null) return;
    const key = keyOf(item)!;
    if (removed.has(key)) return;
    removed.add(key);
    const mine = visit;
    let failure = "";
    try {
      await api.remove(item.plugin, item.id);
    } catch (err) {
      console.error(err);
      removed.delete(key);
      failure = errorText(err);
    }
    if (options.view() === view) refresh();
    if (failure && mine === visit) flash(failure);
  }

  // ↵。打った文字の結果が出ていれば、選んでいる行をすぐに渡す。まだなら、届いたときに渡す。
  function enter(run: (item?: Item) => void) {
    if (shownFor === options.query()) run(current());
    else entered = run;
  }

  function hover(event: MouseEvent, index: number) {
    if (pointer.moved(event) && index !== selected()) select(index, false);
  }

  return {
    items,
    selected,
    empty,
    flashText,
    shown,
    searchedAt,
    current,
    select,
    refresh,
    clear,
    restart,
    remove,
    enter,
    flash,
    hover,
    // 開くたびに呼ぶ。プレビューは開き直したら取り直す。
    reopen() {
      pointer.reset();
      forgetPreviews();
    },
    forgetPreviews,
    bindPreviewBody: (el: HTMLElement) => (previewBody = el),
    inPreviewText: (node: EventTarget | null) =>
      node instanceof Node && Boolean(previewBody?.querySelector("pre")?.contains(node)),
  };
}
