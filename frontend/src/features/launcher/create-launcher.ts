import { createSignal, flush } from "solid-js";
import { api, errorText, type Item, type PreviewContent, type View } from "../../api/wails";
import { createPointer } from "../../ui/input";

// 出ている検索の結果。message は、行がないときに出す言葉。at は、結果が届いた時刻（「3分前」などを数えるもと）。
type Result = { items: Item[]; message?: string; at?: number };

// プレビューに出しているもの。どの行のものかも持つ。
export type Shown = { content: PreviewContent; item: Item };

export const keyOf = (item?: Item) => item && item.plugin + "\n" + item.id;
export const rowId = (index: number) => "row-" + index;

// 一覧を出すビュー（ランチャーと履歴）の状態と操作。どのビューを出しているかと、
// 検索欄の文字と、閉じかけているかどうかは、呼び出し側から受け取る。
export function createLauncher(options: { view: () => View | undefined; query: () => string; blanked: () => boolean }) {
  const [result, setResult] = createSignal<Result>({ items: [] });
  const [selected, setSelected] = createSignal(0);
  // 実行か削除に失敗した理由。文が同じでも、出すたびに別のものとして見分ける。
  const [reason, setReason] = createSignal<{ text: string }>();
  const [shown, setShown] = createSignal<Shown>();

  let searchSeq = 0;
  let previewSeq = 0;
  // 最後に検索を頼んだ文字と、出ている一覧がどの文字の結果か。ビューを替えたり開き直したりしたら、どちらも null。
  let asked: string | null = null;
  let shownFor: string | null = null;
  // 結果が届くのを待っている ↵。待つ間に文字かビューが替わるか、閉じるか、開き直したら、やめる。
  let entered: ((item?: Item) => void) | null = null;
  // 開くか、ビューを替えるか、閉じるたびに替わる。
  let visit = {};
  // ⌃X を押した行。消せなかったら外す。
  const removed = new Set<string | undefined>();
  let previewBody!: HTMLElement;
  let previews = new Map<string, PreviewContent>();
  const pointer = createPointer();

  const items = () => result().items;
  const current = () => items()[selected()];

  function flash(text: string) {
    const mine = { text };
    setReason(mine);
    setTimeout(() => {
      if (reason() === mine) setReason(undefined);
    }, 3000);
  }

  // 利用者が、キーかマウスで行を選んだ。
  function select(index: number, scroll = true) {
    setReason(undefined);
    show(items(), Math.max(0, Math.min(index, items().length - 1)), scroll);
  }

  // 一覧 list の index 番目を選び、プレビューと一緒に描く。
  // マウスで選んだときは、指している行が動かないように、一覧を送らない。
  function show(list: Item[], index: number, scroll = true) {
    setSelected(index);
    preview(list[index]);
    flush();
    if (scroll) document.getElementById(rowId(index))?.scrollIntoView({ block: "nearest" });
  }

  function preview(item?: Item) {
    const seq = ++previewSeq;
    if (!item || !options.view()!.preview) {
      setShown(undefined);
      return;
    }
    const key = keyOf(item)!;
    // 待つ間に忘れることになったら、届いた中身は、新しいほうには覚えない。
    const memory = previews;
    const cached = memory.get(key);
    const last = shown();
    // 同じ行を取り直すあいだは、前の中身を出したままにする。読んでいる途中で、題に戻ったり、先頭に戻ったりしない。
    const same = keyOf(last?.item) === key;
    if (!same) previewBody.scrollTop = 0;
    setShown({ content: cached ?? (same ? last!.content : item.thumb ? {} : { text: item.title }), item });
    if (cached) return;
    api.preview(item.plugin, item.id).then(
      (content) => {
        memory.set(key, content);
        if (seq === previewSeq) setShown({ content, item });
      },
      () => {},
    );
  }

  function forgetPreviews() {
    previews = new Map();
  }

  // 新しい一覧で選ぶ行。同じ文字で検索し直しただけなら、いま選んでいる行のまま。
  function pick(next: Item[], keep?: string) {
    // 消した行なら、下の、なければ上の、いちばん近い残っている行にする。
    const at = selected();
    const near = removed.has(keep) ? [...items().slice(at + 1), ...items().slice(0, at).reverse()].map(keyOf) : [];
    const left = next.map(keyOf);
    return [keep, ...near].map((key) => left.indexOf(key)).find((i) => i >= 0) ?? 0;
  }

  async function refresh() {
    const view = options.view();
    if (!view || options.blanked()) return;
    const typed = options.query();
    if (typed !== asked) {
      asked = typed;
      entered = null;
      setReason(undefined);
    }
    const seq = ++searchSeq;
    let next: Item[] = [];
    let message: string;
    try {
      next = (await api.search(view.id, typed)) ?? [];
      const query = typed.trim();
      message = query ? `「${query}」に一致するものはありません` : view.empty;
    } catch (err) {
      console.error(err);
      // 失敗を「一致なし」や「まだありません」と同じ文言にすると、あるはずのものが無いように見える。
      message = `検索できませんでした（${errorText(err)}）`;
    }
    if (seq !== searchSeq) return;
    const index = pick(next, shownFor === typed ? keyOf(current()) : undefined);
    shownFor = typed;
    setResult({ items: next, message, at: Date.now() });
    show(next, index);
    const run = entered;
    entered = null;
    run?.(current());
  }

  // ビューを替えたか、開き直したので、次の結果では先頭を選ぶ。
  function restart() {
    visit = {};
    asked = shownFor = entered = null;
    setReason(undefined);
  }

  // 何も出さない。実行に失敗して閉じるのをやめるときは、返した関数で、出ていたものを、送ってあった位置も含めて戻す。
  function clear() {
    const list = document.getElementById("list")!;
    const before = { result: result(), selected: selected(), shown: shown(), shownFor, visit, listTop: list.scrollTop, previewTop: previewBody.scrollTop };
    restart();
    searchSeq++;
    setResult({ items: [] });
    preview(undefined);
    return () => {
      ({ shownFor, visit } = before);
      setResult(before.result);
      setShown(before.shown);
      flush();
      list.scrollTop = before.listTop;
      previewBody.scrollTop = before.previewTop;
      show(items(), before.selected, false);
      refresh();
    };
  }

  async function remove() {
    const item = current();
    // ビューを替えて結果がまだなら、出ているのは前のビューの行。
    if (!item || shownFor === null) return;
    const key = keyOf(item)!;
    if (removed.has(key)) return;
    removed.add(key);
    const mine = visit;
    const seen = reason();
    let failure = "";
    try {
      await api.remove(item.plugin, item.id);
      // 待つあいだに出た、あとの失敗の理由は残す。
      if (reason() === seen) setReason(undefined);
    } catch (err) {
      console.error(err);
      removed.delete(key);
      failure = errorText(err);
    }
    refresh();
    if (failure && mine === visit) flash(failure);
  }

  // ↵。打った文字の結果が出ていれば、選んでいる行をすぐに渡す。まだなら、届いたときに渡す。
  function enter(run: (item?: Item) => void) {
    if (shownFor === options.query()) run(current());
    else entered = run;
  }

  // ボタンを押しているあいだは、プレビューの文字を選んでいる途中かもしれないので、行を替えない。
  function hover(event: MouseEvent, index: number) {
    if (pointer.moved(event) && !event.buttons && index !== selected()) select(index, false);
  }

  return {
    result,
    items,
    selected,
    flashText: () => reason()?.text ?? "",
    shown,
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
    inPreviewText: (target: EventTarget | null) => previewBody.querySelector("pre")?.contains(target as Node),
  };
}
