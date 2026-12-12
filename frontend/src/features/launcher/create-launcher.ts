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
  let searched: Promise<void> = Promise.resolve();
  let previewBody: HTMLElement | undefined;
  const previews = new Map<string, PreviewContent>();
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

  function select(index: number, scroll = true) {
    const next = Math.max(0, Math.min(index, items().length - 1));
    setSelected(next);
    clearFlash();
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
    const cached = previews.get(key);
    if (cached) {
      showPreview(cached, item);
      return;
    }
    showPreview(item.thumb ? {} : { text: item.title }, item);
    api.preview(item.plugin, item.id).then(
      (content) => {
        previews.set(key, content);
        if (seq === previewSeq) showPreview(content, item);
      },
      () => {},
    );
  }

  function showPreview(content: PreviewContent, item: Item) {
    setShown({ content, item });
    flush();
    if (previewBody && !content.image && content.text !== undefined) previewBody.scrollTop = 0;
  }

  async function search(keep?: string) {
    const view = options.view();
    if (!view || options.blanked()) return;
    const seq = ++searchSeq;
    let result: Item[] = [];
    let failure = "";
    try {
      result = (await api.search(view.id, options.query())) ?? [];
    } catch (err) {
      console.error(err);
      failure = errorText(err);
    }
    if (seq !== searchSeq) return;
    const query = options.query().trim();
    const message = () => {
      // 失敗を「一致なし」や「まだありません」と同じ文言にすると、あるはずのものが無いように見える。
      if (failure) return `検索できませんでした（${failure}）`;
      if (result.length > 0) return "";
      return query ? `「${query}」に一致するものはありません` : view.empty;
    };
    setItems(result);
    setSearchedAt(Date.now());
    setEmpty(message());
    flush();
    const kept = keep ? result.findIndex((item) => keyOf(item) === keep) : -1;
    select(kept >= 0 ? kept : 0);
  }

  function refresh(keep?: string) {
    searched = search(keep).catch((err) => console.error(err));
    return searched;
  }

  function clear() {
    searchSeq++;
    setItems([]);
    setEmpty("");
    flush();
    preview(undefined);
  }

  async function remove() {
    const list = items();
    const item = list[selected()];
    if (!item || !options.view()?.removable) return;
    const neighbour = list[selected() + 1] ?? list[selected() - 1];
    let failure = "";
    try {
      await api.remove(item.plugin, item.id);
    } catch (err) {
      console.error(err);
      failure = errorText(err);
    }
    previews.delete(keyOf(item)!);
    // 消せなかったら行は残るので、隣ではなく同じ行を選んだままにして理由を出す。
    await refresh(keyOf(failure ? item : neighbour));
    if (failure && keyOf(current()) === keyOf(item)) flash(failure);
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
    searched: () => searched,
    clear,
    remove,
    flash,
    clearFlash,
    hover,
    // 開くたびに呼ぶ。プレビューは開き直したら取り直す。
    reopen() {
      pointer.reset();
      previews.clear();
    },
    forgetPreviews: () => previews.clear(),
    bindPreviewBody: (el: HTMLElement) => (previewBody = el),
    inPreviewText: (node: EventTarget | null) =>
      node instanceof Node && Boolean(previewBody?.querySelector("pre")?.contains(node)),
  };
}
