// キーとマウスの読み方のうち、一覧と設定画面の両方が使うもの。

export const ctrlOnly = (event: KeyboardEvent) => event.ctrlKey && !event.metaKey && !event.altKey;

// 行を上下に動かすキー。↓ と ⌃N は 1、↑ と ⌃P は -1、それ以外は 0。
export function rowStep(event: KeyboardEvent) {
  const letter = ctrlOnly(event) ? event.key.toLowerCase() : "";
  if (event.key === "ArrowDown" || letter === "n") return 1;
  if (event.key === "ArrowUp" || letter === "p") return -1;
  return 0;
}

// 画面を出した直後は、マウスが止まっていても mousemove が1回来ることがある。
// 出してから最初の1回と、位置の変わらない mousemove は、動いたとみなさない。
export function createPointer() {
  let last = "";
  let armed = false;
  return {
    reset: () => void (armed = false),
    moved(event: MouseEvent) {
      const position = `${event.screenX},${event.screenY}`;
      const moved = armed && position !== last;
      last = position;
      armed = true;
      return moved;
    },
  };
}
