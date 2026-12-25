/*
この oracle は、スクリーンショットの注釈画面の約束を受け持つ。操作が作る図形の一覧と、注釈を入れたあと ⌘Z・⇧⌘Z で
見た目がどこへ戻るかと、帯の取り消し・やり直しのボタンが押せるかで、本番の画面にキーとポインタで操作して確かめる。
受け持つコードは src/features/editor/create-editor.ts#createEditor。

```ts
⌘Z                       // → 直前に見た目を変えた操作の、前の見た目に戻る
⇧⌘Z                      // → 取り消した順の逆にたどって戻る。見た目を変える新しい操作のあとは、やり直せない
動かして元の場所で離す → ⌘Z  // → その前の変更が取り消される（空振りしない）
打っている途中に ⌘Z         // → 入力欄の中の取り消し。注釈も履歴も変えない
打っている途中に帯の取り消し    // → 打った文字を確定してから、それを取り消す（やり直せば戻る）
次の画像が届く               // → 注釈も、取り消し・やり直しの履歴も空になる
↵                        // → コピーされる画像の注釈は、画面に見えている注釈と同じ
```

囲いをつかんで遠くへ動かし、ちょうど元の場所に戻して離したら、取り消しの履歴はどうなるか。見た目は何も変わっていない。
だから履歴も変わらず、次の ⌘Z は、その前に描いた囲いを消す。押しただけ・画面で 3px に満たない動き・同じ色の選び直し・
変えずに確定した打ち直し・端の段より先への文字の大きさの変更が、どれも履歴を増やさないのと同じ扱いになる。

取り消しは、3つで決まる。戻り先の積み上げ（過去の見た目）、進み先の積み上げ（取り消した見た目）、いまの見た目。
見た目を変えた操作だけが、いまの見た目を戻り先に積み、進み先を捨てる。⌘Z は戻り先から1段、⇧⌘Z は進み先から1段取り出す。

- 取り消し: どんな操作の並びのあとでも、⌘Z（帯のボタン、何も選んでいないときの ⌫ も同じ）は、直前に見た目を変えた操作の
  前の見た目に、図形の種類・位置・形・色・太さ・文字まで同じに戻す。戻り先がなければ何も変えない。取り消しのボタンは、
  戻り先があるときだけ押せる（docs/usage.md「取り消す / やり直す」、editor.test.tsx「⌘Z で新しいものから取り消し」
  「できないときは押せなくなる」）。打っている途中の ⌘Z・⇧⌘Z は入力欄に任せて注釈を変えず（editor.test.tsx「打っているあいだは、
  道具・色・取り消し・コピーのキーを入力欄に任せる」）、帯のボタンは、↵ やコピーのボタンと同じく打った文字を確定してから
  取り消す・やり直す。次の画像が届いたら、注釈も戻り先も進み先も捨てる（editor.test.tsx「Go から次の画像が届いたら、それに替えて、
  注釈と取り消しの履歴を捨てる」「文字を打っている途中で次の画像が届いたら、打ちかけを捨てる」）。
- やり直し: どんな操作の並びのあとでも、⇧⌘Z（帯のボタンも同じ）は、取り消した順の逆に見た目をたどって戻す。見た目を変える
  新しい操作は、進み先を捨てる。やり直しのボタンは、進み先があるときだけ押せる（editor.test.tsx「⇧⌘Z で取り消した順の
  逆にやり直す」「やり直せるものは捨てる」）。
- 何も変えない操作: 見た目を何も変えない操作は、どんな操作のあとでも、戻り先も進み先も変えない（create-editor.ts の restyle と
  resizeText の説明、editor.test.tsx「押しただけと、画面で 3px に満たない動きでは…取り消しの履歴も変えない」「変えずに
  確定したら、取り消しの履歴を増やさない」、動かして元に戻す場合は togana の判断）。破れると、⌘Z が見た目を変えずに空振りし、
  やり直せるはずのものが消える。
- コピー: どんな操作の並びのあとでも、↵ でコピーされる画像に焼き込まれる注釈は、そのとき画面に見えている注釈と同じ
  （docs/usage.md「注釈を入れた画像をコピーして閉じます」）。
- 例外を出さない: どんな操作の並びでも、画面は例外もコンソールのエラーも出さない。
- 操作の結果: どんな操作の並びのあとでも、画面の注釈は、操作が作ったとおりになる。A・R・T の道具で、押した点から離した点
  までの矢印、押した点と離した点を角にした囲い、押した点を1行目の縦の中央にした文字を作り、色は 1〜6（帯の赤・黄・緑・
  青・黒・白）、太さと文字の大きさは帯の小・中・大。選んだ図形はドラッグした分だけ動き、つまみはその端・角だけを動かし、
  ⌫ は選んだ図形だけを消し、色・太さ・⌘+ / ⌘− は選んだ図形だけを変える（文字は1行目の上端を動かさない）。位置は画像の
  ピクセルで、画面での動きを表示の倍率で割ったもの（docs/usage.md の道具と操作の表、editor.test.tsx の囲い・文字のテスト）。
- マウスの下のもの: どんな操作の並びのあとでも、帯の案内の「ドラッグ …」「ダブルクリック 打ち直す」と、動かす・つかむ・大きさを
  変えるカーソルは、マウスの下にある図形やつまみのことだけを言う。マウスを動かさずに図形が消えたり替わったりしても、もうない
  もののことは言わない（editor.test.tsx「つかめる図形の上にマウスを置くと…外れると消える」「…次の画像が届いたり、閉じたり
  したら、案内とカーソルを戻す」）。チェックは、案内とカーソルを読んでから、マウスを外へ出して同じ場所へ戻し、読み直したものと比べる。
- マウスを置いた所: どんな操作の並びのあとでも、つまみ・線・文字の上にマウスを置けば、必ずその案内・カーソル・つまみが出て、
  囲いの中・何もない所・画像の外では出ない（editor.test.tsx「つかめる図形の上にマウスを置くと…外れると消える」）。
- マウスを置いたまま: マウスを動かさずに、描き終える・取り消す・やり直すなどで図形が変わったら、案内とカーソルは、いまマウスの
  下にあるものに合う。下に来た図形の案内も、すぐに出る（togana の判断）。
  コピーを送り始めたときと、失敗したときも同じ（返事を待つあいだは、何もつかめない）。
- 閉じ方とコピー: どんな操作の並びでも、途中で閉じず、何も送らない。並びのあとの ↵・⌘C（メニューのコピーとしても）・帯の
  コピーのボタン・esc は、注釈を入れた画像を元の解像度で1回だけ送ってから、いまの画像を1回だけ閉じる。
  押しっぱなしの ↵ の繰り返しでは何もしない。esc は、いちばん内側のもの（引いている・動かしている・形を変えている途中のもの、
  打ちかけ、選んでいる図形）だけをやめ、どれもないときだけコピーして閉じる（docs/usage.md の操作表、editor.test.tsx の esc のテスト）。
- 帯で選ばれているもの: どんな操作の並びのあとでも、帯で押されている道具・色・太さは、最後に選んだもの（A・R・T か道具の
  ボタン、1〜6 か色のボタン、太さのボタン。はじめは矢印・赤・中）。図形を選んでも、取り消しても、次の画像が届いても変わらず、
  打っているあいだの A・R・T・1〜6 では替わらない（editor.test.tsx の帯のテスト）。
- 打っている途中の入力欄: 新しく打つ・打ち直す・途中で帯の色や太さ、⌘+ / ⌘− を使うどの途中でも、入力欄は確定したときの文字と
  同じ場所（左端と1行目の上端）・画面での大きさ・色に出ている（editor.test.tsx の打ち直しと縮めた画像のテスト）。
- ドラッグの途中: 矢印や囲いを引いている途中・動かしている途中・つまみで形を変えている途中に、描き直されたあとの注釈は、
  その場所で離したときの注釈と同じ（docs/usage.md の操作表）。
- コピーの失敗: ↵ のコピーを Go が受け取れなかったら、理由を帯に出し、閉じずに注釈を残す。もう一度 ↵ で、ふつうにコピーして
  1回だけ閉じる（editor.test.tsx のコピーの失敗のテスト）。
- 描き終えた知らせ: 最後に届いた画像の番号で EditorReady をちょうど1回呼ぶ。呼ぶのは届いた番号だけで、届いた順（editor.test.tsx
  の EditorReady のテスト）。
- 閉じたあと: キー・メニューのコピー・Go からの「閉じる」・ドラッグは効かず、何も送らない。次の画像が届くと前のものは
  何も残っておらず、↵ で注釈のない画像を送って1回だけ閉じる（editor.test.tsx の閉じたあとのテスト）。
- 修飾キー: 効く組み合わせのほかの修飾キーといっしょのキーは何もせず、そのキーのふつうの働きも止めない。効くキーは、ふつうの
  働きを止める（editor.test.tsx の修飾キーのテスト）。
- 画像がない画面: esc と Go からの「閉じる」のほかは効かない。esc と「閉じる」は、Go がいま出している画像を1回だけ閉じてもらい、
  聞いている間に画像が届いたら閉じない（editor.test.tsx の画像を受け取れていない画面のテスト）。
- 帯の案内: どんな操作の並びの、どの時点でも、帯の案内はいまできることを言う。打っている途中は確定・改行・大きさ・入力を
  やめる、選んでいるときは（テキストなら大きさ、ほかは色）・消す・選ぶのをやめる、どちらでもないときはコピーして閉じる・
  取り消せるときだけ取り消す・閉じる。マウスの下のものの案内は除いて比べる（editor.test.tsx の案内の決まった文）。

操作の結果の法則では、並びの組み立てが、操作ごとに図形の一覧（種類・画像のピクセルでの位置・色の番号・太さの番号・文字）を
手で持ち、チェックは画面に描かれた図形と1つずつ比べる。色は、帯の左から n 番目のボタンに見えている色と比べ、囲いの線の
太さは数値を予測せず、同じ太さどうしで同じ・小 < 中 < 大・画面で同じに見えることを見る。

取り消しの法則のモデルは見た目そのものを計算しない。法則が言うのは「どの時点の見た目に戻るか」なので、戻り先と進み先をチェックポイントの番号で
積み（ボタンで確定した文字の見た目は、まだ画面に出ていないので仮の番号で積み、初めて出たときの番号を覚える）、
操作ごとに、画面の見た目がどの番号の見た目と同じであるべきか（変える操作なら、ひとつ前と違うべきか）と、2つのボタンが
押せるべきかを予測する。どの操作が見た目を変えるかは、並びの組み立て（editor-model-oracle.ts）が操作の中身から決める。画像を
横 4・縦 3 のマスに分けて1マスに1つずつ図形を置き、マスの内側でだけ動かすので、つかむ場所が別の図形に当たらず、画像の端で
止まる動きも、端の囲いを外へ引く並びでしか起きない。ドライバーは、テストと同じ偽の canvas が描いた図形を見た目として読み、
ボタンの押せる・押せないを読む。チェックは操作ごとに比べる。表示の倍率は 1 と 0.5 を混ぜる（3px の判定は画面の px で決まる）。

図形がどこへ動くか（つかんだ場所が端から 16px 内側にとどまる、など）と、重なった図形のどれをつかむかは、この oracle では
確かめない。取り消しとは別の約束で、並びがマスの内側にとどまるのもそのため。テキストは1行、3文字まで、大きさは 36px まで。
打っている途中の取り消しは、新しく打ち始めた文字でだけ並びに入る（打ち直しの途中は入らない）。次の画像は、いまの画像と同じ大きさ。
*/
import fc from "fast-check";
import { flush } from "solid-js";
import { vi } from "vitest";
import { differs, oracleProperty, pass, violation, type Observation, type Verdict } from "@tanstack/oracles";
import { css } from "../../../styled-system/css";
import { SHOT } from "../../test/backend";
import type { Mark } from "../../test/canvas";
import { openEditor, type EditorScreen } from "../../test/screen";
import { backend } from "../../test/setup";
import { ENDS, FREE_KEYS, FIRST_PICKED, TOOL_IDS, expectations, type Peek, LABELS, LINE, type Shape, MAX_STEPS, OPS, PARAM, simulate, TEXTS, viewsOf, ZOOMS, type Command, type End, type History, type Step, type View } from "./editor-model-oracle";

// ── 並び ─────────────────────────────────────────────────

const stepArb = fc.record({
  op: fc.constantFrom(...OPS),
  p: fc.integer({ min: 0, max: PARAM }),
  q: fc.integer({ min: 0, max: PARAM }),
  r: fc.integer({ min: 0, max: PARAM }),
  s: fc.integer({ min: 0, max: PARAM }),
});
const historyArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(...ZOOMS),
  steps: fc.array(stepArb, { minLength: 1, maxLength: MAX_STEPS }),
});

const S = (op: Step["op"], p = 0, q = 0, r = 0, s = 0): Step => ({ op, p, q, r, s });
// 決まった始まりのあとに、生成された並びを続ける（長さの上限を超えた分は落とす）。
const after = (prefix: Step[]) => (g: History): History => ({ ...g, steps: [...prefix, ...g.steps].slice(0, MAX_STEPS) });
// 閉じ方も選ぶ並び（閉じ方とコピーの法則）。
const endedArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(...ZOOMS),
  steps: fc.array(stepArb, { minLength: 1, maxLength: MAX_STEPS }),
  end: fc.constantFrom(...ENDS),
});
const AB = TEXTS.indexOf("ab");
const BLANK = TEXTS.indexOf(" ");
// 囲いを描く（q = 1）。最初の空いたマスに置く。
const RECT = S("draw", 0, 1);
const ARROW = S("draw", 0, 0, 3, 7);

// ── 解決とモデル ───────────────────────────────────────────

type Plan = { history: History; zoom: number; steps: Command[][] };
const resolve = (history: History): Plan => ({ history, zoom: history.zoom, steps: simulate(history).map((s) => s.commands) });
const model = (plan: Plan) => expectations(simulate(plan.history));
type Expected = ReturnType<typeof model>;

// 並びに現れた場面。properties ごとに、要る場面（states）と数えるだけの場面（measured）に分ける。
const reachedOf = (plan: Plan) => new Set([...simulate(plan.history).flatMap((s) => s.labels), ...(plan.history.end ? [`closed by ${plan.history.end}`] : [])]);
const split = (states: readonly string[]) => ({ states, measured: LABELS.filter((l) => !states.includes(l)) });

// ── ドライバー ─────────────────────────────────────────────

// 画面に見えている注釈。テストと同じく、座標の端数を落とす。
// 帯のボタンの名前と、道具の絵。
type Bar = { tools: { name: string; glyph: string }[]; colors: string[]; sizes: string[] };
const barOf = (screen: EditorScreen): Bar => {
  const names = (group: string) => [...document.querySelectorAll(`#toolbar [aria-label="${group}"] button`)].map((b) => b.getAttribute("aria-label") ?? "");
  return { tools: TOOL_IDS.map((id) => ({ name: screen.$("#tool-" + id)?.getAttribute("aria-label") ?? "", glyph: screen.$(`#tool-${id} path`)?.getAttribute("d") ?? "" })), colors: names("色"), sizes: names("太さ") };
};
type Look = { view: unknown[]; canUndo: boolean; canRedo: boolean; picked: { tool: string; color: string; size: string }; hints: string; marks: Mark[] };
const round = <T,>(value: T): T => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v)));
const look = (screen: EditorScreen): Look => ({ view: round(screen.drawn()), canUndo: screen.canUndo(), canRedo: screen.canRedo(), picked: screen.picked(), hints: screen.hints(), marks: round(screen.marks()) });

// rgb(…) で返ってきた色も、#rrggbb にそろえる。
function hex(color: string) {
  const m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color);
  return m ? "#" + m.slice(1).map((n) => Number(n).toString(16).padStart(2, "0")).join("") : color.toLowerCase();
}

function run(screen: EditorScreen, command: Command, zoom: number): KeyboardEvent | undefined {
  if (command.t === "key") return screen.key(command.key, { code: command.code, metaKey: !!command.meta, shiftKey: !!command.shift, ctrlKey: !!command.ctrl, altKey: !!command.alt });
  if (command.t === "press") screen.press(command.x * zoom, command.y * zoom);
  else if (command.t === "move") screen.moveTo(command.x * zoom, command.y * zoom);
  else if (command.t === "release") screen.release(command.x * zoom, command.y * zoom);
  else if (command.t === "dbl") {
    // 本物のダブルクリックは、2 回のクリックのあとに届く（1 回目のクリックで、その図形が選ばれる）。
    for (const _ of [1, 2]) {
      screen.press(command.x * zoom, command.y * zoom);
      screen.release(command.x * zoom, command.y * zoom);
    }
    screen.dblclick(command.x * zoom, command.y * zoom);
  }
  else if (command.t === "click") screen.click(screen.$("#" + command.id)!);
  else if (command.t === "write") screen.write(command.text);
  // Solid は書き込みをまとめて反映するので、次の入力の前に反映させる（道具や色を替えたあとなど）。
  flush();
  return undefined;
}

// 画像ごとに番号を替えて開く（Go の代わりは、閉じた番号の画像を二度と出さない）。
let token = 1000;

// 打っている途中の入力欄の場所（left・top は画像に対する %、それを画像のピクセルに直す）・文字の大きさ（画面の px）・色。
type Input = { x: number; top: number; px: number; color: string } | null;
function inputOf(screen: EditorScreen): Input {
  const style = screen.input().style;
  if (!style.left) return null;
  return {
    x: (parseFloat(style.left) * SHOT.width) / 100,
    top: (parseFloat(style.top) * SHOT.height) / 100,
    px: Number(/(\d+(?:\.\d+)?)px/.exec(style.font)?.[1]),
    color: hex(style.color),
  };
}

// 画像の上のカーソル（テストと同じく、cursor のクラスで読む）。
const CURSORS = ["crosshair", "text", "move", "grab", "nwse-resize", "nesw-resize"];
const cursorOf = (canvas: HTMLElement) => CURSORS.filter((name) => canvas.classList.contains(css({ cursor: name }))).join(",");
const pointing = (screen: EditorScreen) => ({ hints: screen.hints(), cursor: cursorOf(screen.canvas) });

type Observe = (checkpoint: string, value: unknown) => void;
// Go が返す、コピーできなかった理由。
const FAILURE = "コピーできません。";
const driver = (plan: Plan, observe: Observe) => drive(plan, observe, {});
// 本物のマウスと同じく、押す前・ダブルクリックの前に、ボタンを押さずにその場所へ動かす。操作のあとごとに、帯の案内とカーソルを読み、
// マウスをいったん外へ出してから同じ場所へ戻して、もう一度読む（戻したときに、マウスの下にあるものを読み直す）。
const mouseDriver = (plan: Plan, observe: Observe) => drive(plan, observe, { mouse: true });
// mouseDriver と同じ。並びのあとに、マウスを動かさずに ↵ でコピーし、返事を待つあいだと、失敗したあとも読む。
const restingDriver = (plan: Plan, observe: Observe) => drive(plan, observe, { mouse: true, failing: true });
// 並びの閉じ方（plan.history.end）で閉じる。操作のあとごとに、閉じた回数と送った回数を読む。
const endingDriver = (plan: Plan, observe: Observe) => drive(plan, observe, { ending: true });
// 本物のマウスと同じく動かし（mouseDriver と同じ）、観測の前に描き直しのフレームを待つ
// （マウスの下が変わったときのつまみは、次のフレームで描き直される）。
const settledDriver = (plan: Plan, observe: Observe) => drive(plan, observe, { mouse: true, settle: true });
// 並びのあとに、マウスを注釈の上や何もない所へ順に置いて、案内・カーソル・つまみを読む。
const hoverDriver = (plan: Plan, observe: Observe) => drive(plan, observe, { tour: true });
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

// マウスを置く場所（画像の px）と、そこにあるもの。
type Spot = { name: string; on: "end" | "corner" | "line" | "text" | "nothing"; at: [number, number]; shape?: Shape };
const LEFT: Spot = { name: "画像の外", on: "nothing", at: [0, 0] };
// 並びのあとの注釈ごとに、つまみ・線・文字の上と、囲いの中。最後に何もない所と、もう一度注釈の上（そこから画像の外へ出る）。
// slip は、画面で 5px のずれ。
function spotsOf(plan: Plan): Spot[] {
  const shapes = (simulate(plan.history).at(-1)?.shapes ?? []) as Shape[];
  const slip = 5 / plan.zoom;
  const spots = shapes.flatMap((shape): Spot[] => {
    if (shape.kind === "arrow") {
      const [mx, my] = [(shape.x1 + shape.x2) / 2, (shape.y1 + shape.y2) / 2];
      const long = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
      return [
        { name: "矢印の根元", on: "end", at: [shape.x1, shape.y1], shape },
        { name: "矢印の軸", on: "line", at: [mx, my], shape },
        { name: "矢印の先から 5px", on: "end", at: [shape.x2, shape.y2 + slip], shape },
        { name: "矢印の軸から 5px", on: "line", at: [mx - ((shape.y2 - shape.y1) / long) * slip, my + ((shape.x2 - shape.x1) / long) * slip], shape },
      ];
    }
    if (shape.kind === "rect") {
      const [right, bottom] = [shape.x + shape.w, shape.y + shape.h];
      const [mx, my] = [shape.x + shape.w / 2, shape.y + shape.h / 2];
      return [
        { name: "囲いの左上の角", on: "corner", at: [shape.x, shape.y], shape },
        { name: "囲いの左の線", on: "line", at: [shape.x, my], shape },
        { name: "囲いの右上の角から 5px", on: "corner", at: [right, shape.y + slip], shape },
        // 小さい囲いでは、真ん中も線に近い。
        ...(Math.min(shape.w, shape.h) * plan.zoom >= 50 ? [{ name: "囲いの中", on: "nothing", at: [mx, my] } as Spot] : []),
        { name: "囲いの右下の角", on: "corner", at: [right, bottom], shape },
        { name: "囲いの下の線から 5px", on: "line", at: [mx, bottom - slip], shape },
      ];
    }
    return [{ name: "テキスト", on: "text", at: [shape.x + 2, shape.y + 2] }];
  });
  // マスの角には、どの注釈も来ない（注釈はマスの内側 40px から描く。端の囲いは左の辺だけが端にある）。
  return [...spots, { name: "何もない所", on: "nothing", at: [200, 200] }, ...spots.slice(0, 1)];
}

async function drive(plan: Plan, observe: Observe, { mouse = false, ending = false, settle = false, tour = false, failing = false }: { mouse?: boolean; ending?: boolean; settle?: boolean; tour?: boolean; failing?: boolean }) {
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  let current = shot;
  const errors: string[] = [];
  // この画面が閉じた画像の番号（番号は画面ごとに新しいので、前の画面のものは混ざらない）と、送ったもの。
  // 番号は走らせるたびに変わるので、最初の画像からいくつ目かで持つ。
  const closed = () => backend.argsOf("EditorClose").map(([t]) => (t as number) - shot.token).filter((t) => t >= 0);
  const sentFrom = backend.posts.length;
  const sent = () => backend.posts.slice(sentFrom).map((p) => `${p.method} ${p.url}`);
  const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(" ")));
  const onError = (event: ErrorEvent) => void errors.push(String(event.message));
  window.addEventListener("error", onError);
  // 画面を開くところや見た目を読むところで投げた例外も、観測として残す（「エラーを出さない」の法則が判定する）。
  let screen: EditorScreen | null = null;
  try {
    screen = await openEditor(backend, shot);
    const opened = screen;
    screen.display.zoom = plan.zoom;
    // 帯の色ボタン（左から 1〜6）に見えている色。
    observe("palette", [1, 2, 3, 4, 5, 6].map((i) => hex(screen!.$("#color-" + i)?.style.backgroundColor ?? "")));
    observe("bar", barOf(screen));
    observe("step 0", look(screen));
    // 押したあとに、画面の canvas を描き直した回数を数える。
    let redrawsAtPress = 0;
    // マウスがいまある場所（画面の px と、画像の px）。
    let pointer: [number, number] | null = null;
    let spot: [number, number] = [0, 0];
    const outside = () => spot[0] < 0 || spot[1] < 0 || spot[0] > shot.width || spot[1] > shot.height;
    // いまの案内とカーソルと、マウスをいったん外へ出してから同じ場所へ戻したときのもの。
    // その場所が画像の外なら、戻しても canvas の上には来ないので、出たまま。
    const reread = (checkpoint: string) => {
      if (!pointer) return;
      const shown = pointing(opened);
      // 動きごとに反映させる（本物のマウスの動きは、1つずつ別のイベントとして届く）。
      opened.moveTo(-40, -40);
      flush();
      if (outside()) opened.leave();
      else opened.moveTo(...pointer);
      flush();
      observe(checkpoint, { shown, fresh: pointing(opened), at: spot });
    };
    for (const [i, commands] of plan.steps.entries()) {
      // 効かないはずのキーで、ふつうの働きを止めたかどうか。
      const free: boolean[] = [];
      const acts: boolean[] = [];
      for (const command of commands) {
        try {
          // Go が次の画像を出す。番号を替えて送る（閉じるときは、いちばん新しい番号を添える）。
          if (command.t === "frame") {
            // 描き直しは次のフレームで行われる。
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            flush();
            observe(`drag ${i + 1}`, round(opened.drawn()));
            observe(`redraws ${i + 1}`, opened.redraws() - redrawsAtPress);
          } else if (command.t === "peek") {
            if (settle) {
              await nextFrame();
              flush();
            }
            observe(`peek ${i + 1}`, { hints: opened.hints(), input: inputOf(opened), marks: round(opened.marks()), view: round(opened.drawn()) });
          } else if (command.t === "next") {
            current = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
            opened.shot(current);
          } else {
            let left = false;
            if (command.t === "press" || command.t === "move" || command.t === "release" || command.t === "dbl") {
              pointer = [command.x * plan.zoom, command.y * plan.zoom];
              spot = [command.x, command.y];
              if (mouse && (command.t === "press" || command.t === "dbl")) opened.moveTo(...pointer);
              // 画像の外で離すと、本物のブラウザは、つかまえていたポインタを放したあとに、canvas から出たと知らせる。
              left = command.t === "release" && outside();
            }
            const event = run(opened, command, plan.zoom);
            if (command.t === "press") redrawsAtPress = opened.redraws();
            if (command.t === "key") flush();
            if (command.t === "key" && command.free) free.push(!!event?.defaultPrevented);
            if (command.t === "key" && command.acts) acts.push(!!event?.defaultPrevented);
            if (mouse && left) {
              // 離したことと、出たことは、別々の知らせとして届く。画面への反映は、知らせのたびに済む。
              opened.leave();
              flush();
            }
          }
        } catch (error) {
          errors.push(String(error));
        }
      }
      // 効かないはずのキーのあとは、Go とのやりとりを待つ（コピーや閉じるは、あとから起きる）。
      if (free.length) await opened.idle();
      if (settle) {
        await nextFrame();
        flush();
      }
      observe(`step ${i + 1}`, look(opened));
      if (free.length) observe(`free ${i + 1}`, free);
      if (acts.length) observe(`acts ${i + 1}`, acts);
      if (ending) observe(`sent ${i + 1}`, { closed: closed(), sent: sent() });
      if (mouse) reread(`pointer ${i + 1}`);
    }
    if (failing) {
      const respond = backend.respond;
      let answer = (_: Response) => {};
      backend.respond = () => new Promise((resolve) => (answer = resolve));
      const posts = backend.posts.length;
      screen.key("Enter", { code: "Enter" });
      await vi.waitFor(() => {
        if (backend.posts.length === posts) throw new Error("まだ送っていない");
      }, { timeout: 2000, interval: 2 });
      flush();
      reread("pointer sending");
      answer(new Response(FAILURE + "\n", { status: 500 }));
      backend.respond = respond;
      await vi.waitFor(() => {
        if (!opened.hints().includes(FAILURE)) throw new Error("理由が出ていない");
      }, { timeout: 2000, interval: 2 });
      reread("pointer failed");
    }
    // ↵ でコピーして閉じる。コピーの画像は、閉じる前に作られる。
    const shown = round(screen.drawn());
    // Go に「描き終えた」と知らせた画像の番号（最初の画像からいくつ目か）。最後に届いた画像は、知らせ終えるまで待つ。
    const latest = current.token - shot.token;
    const readied = () => backend.argsOf("EditorReady").map(([t]) => (t as number) - shot.token).filter((t) => t >= 0);
    await vi.waitFor(() => {
      if (!readied().includes(latest)) throw new Error("まだ知らせていない");
    }, { timeout: 2000, interval: 2 }).catch(() => {});
    const ready = readied();
    observe("ready", {
      latestOnce: ready.filter((t) => t === latest).length === 1,
      onlySent: ready.every((t) => t >= 0 && t <= latest),
      inOrder: ready.every((t, j) => j === 0 || t > ready[j - 1]),
    });
    if (tour) {
      const spots = spotsOf(plan);
      for (const [j, spot] of [...spots, LEFT].entries()) {
        if (spot === LEFT) screen.leave();
        else screen.moveTo(spot.at[0] * plan.zoom, spot.at[1] * plan.zoom);
        flush();
        await nextFrame();
        flush();
        observe(`spot ${j + 1}`, { ...pointing(screen), marks: round(screen.marks()) });
      }
    }
    const end: End = (ending && plan.history.end) || "enter";
    if (end === "failed copy") {
      // Go がコピーできなかった理由を返す。理由が帯に出るまで待つ。
      const respond = backend.respond;
      backend.respond = () => new Response(FAILURE + "\n", { status: 500 });
      screen.key("Enter", { code: "Enter" });
      try {
        await vi.waitFor(() => {
          if (!screen!.hints().includes(FAILURE)) throw new Error("理由が出ていない");
        }, { timeout: 2000, interval: 2 });
      } catch (error) {
        errors.push(String(error));
      } finally {
        backend.respond = respond;
      }
      await screen.idle();
      observe("failed", { closed: closed(), sent: sent(), hints: screen.hints(), view: round(screen.drawn()), shown });
    }
    if (end === "held enter") {
      // 押しっぱなしの ↵ の繰り返しでは、何も起きない。
      screen.key("Enter", { code: "Enter", repeat: true });
      await screen.idle();
      observe("held", { closed: closed(), sent: sent() });
    }
    if (end === "esc") screen.key("Escape", { code: "Escape" });
    else if (end === "command C") screen.key("c", { code: "KeyC", metaKey: true });
    else if (end === "menu copy") {
      const event = new Event("copy", { bubbles: true, cancelable: true });
      document.dispatchEvent(event);
      observe("menu", { prevented: event.defaultPrevented });
    }
    else if (end === "copy button") screen.click(screen.$("#copy")!);
    else screen.key("Enter", { code: "Enter" });
    await vi.waitFor(() => {
      if (!backend.argsOf("EditorClose").some(([t]) => t === current.token)) throw new Error("まだ閉じていない");
    }, { timeout: 2000, interval: 2 });
    const output = screen.output();
    observe("copy", { shown, copied: output ? round(output.drawn.slice(1)) : null, marks: output ? round(output.marks) : null });
    if (ending) {
      await screen.idle();
      observe("end", { closed: closed(), sent: sent(), latest: current.token - shot.token, size: output && { width: output.width, height: output.height } });
      // 閉じたあとのキー・コピー・Go からの「閉じる」・ドラッグ。どれも効かない。
      const events = [screen.key("Enter", { code: "Enter" }), screen.key("c", { code: "KeyC", metaKey: true }), screen.key("Backspace", { code: "Backspace" })];
      const copyEvent = new Event("copy", { bubbles: true, cancelable: true });
      document.dispatchEvent(copyEvent);
      screen.key("Escape", { code: "Escape" });
      backend.emit("editor-close", undefined);
      screen.press(20, 20);
      screen.moveTo(120, 90);
      screen.release(120, 90);
      await screen.idle();
      observe("after close", { prevented: [...events, copyEvent].map((e) => e.defaultPrevented), closed: closed(), sent: sent(), canUndo: screen.canUndo() });
      // 次の画像が届く。前の注釈・取り消し・打ちかけ・理由は残っていない。↵ でその画像をコピーして閉じる。
      current = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
      screen.shot(current);
      await vi.waitFor(() => {
        if (!backend.argsOf("EditorReady").some(([t]) => t === current.token)) throw new Error("まだ開いていない");
      }, { timeout: 2000, interval: 2 });
      observe("reopened", { view: round(screen.drawn()), canUndo: screen.canUndo(), canRedo: screen.canRedo(), hints: screen.hints(), typing: !screen.input().classList.contains(css({ display: "none" })) });
      screen.key("Enter", { code: "Enter" });
      await vi.waitFor(() => {
        if (!backend.argsOf("EditorClose").some(([t]) => t === current.token)) throw new Error("まだ閉じていない");
      }, { timeout: 2000, interval: 2 });
      await screen.idle();
      const again = screen.output();
      observe("reclosed", { closed: closed(), sent: sent(), copied: again ? round(again.drawn.slice(1)) : null });
    }
  } catch (error) {
    errors.push(String(error));
  } finally {
    try {
      screen?.dispose();
    } catch (error) {
      errors.push(String(error));
    }
    window.removeEventListener("error", onError);
    spy.mockRestore();
  }
  observe("errors", errors);
}

// ── チェック ─────────────────────────────────────────────

const looks = (trace: ReadonlyArray<Observation>) => trace.filter((o) => o.checkpoint.startsWith("step ")).map((o) => o.value as Look);
const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;

// 操作ごとの見た目の約束（同じであるべき見た目と同じか、変える操作なら、ひとつ前と違うか）。
function viewHolds(law: string, k: number, seen: Look[], e: Expected[number]): Verdict | undefined {
  const at = `step ${k}`;
  if (e.equals !== null) return differs(at, law, seen[k].view, seen[e.equals].view, `step ${e.equals} と同じ見た目であるべき`);
  if (e.differsFrom !== null && JSON.stringify(seen[k].view) === JSON.stringify(seen[e.differsFrom].view)) {
    return violation(at, `見た目を変える操作のはずが、step ${e.differsFrom} と同じ見た目のまま`, law);
  }
  if (e.adds !== null) {
    // ボタンで確定した文字の見た目は、打ち始める前の見た目に、テキストを1つ足したもの。
    const base = seen[e.adds].view;
    const now = seen[k].view;
    const last = now.at(-1) as { kind?: string } | undefined;
    if (now.length !== base.length + 1 || JSON.stringify(now.slice(0, -1)) !== JSON.stringify(base) || last?.kind !== "text") {
      return violation(at, `打った文字を確定した見た目のはずが、step ${e.adds} の見た目にテキストを1つ足したものになっていない`, law);
    }
  }
  return undefined;
}

function checkSteps(law: string, trace: ReadonlyArray<Observation>, expected: Expected, which: (e: Expected[number]) => boolean, flags: ("canUndo" | "canRedo")[]): Verdict {
  const seen = looks(trace);
  for (let k = 1; k < seen.length; k++) {
    const e = expected[k - 1];
    for (const flag of flags) {
      const verdict = differs(`step ${k}`, law, { [flag]: seen[k][flag] }, { [flag]: e[flag] });
      if (verdict) return verdict;
    }
    if (which(e)) {
      const verdict = viewHolds(law, k, seen, e);
      if (verdict) return verdict;
    }
  }
  return pass;
}

// 校正のための、壊した観測。k 番目の操作のあとの観測を、f で書き換える。
const corruptStep = (trace: ReadonlyArray<Observation>, k: number, f: (look: Look) => Look) =>
  trace.map((o) => (o.checkpoint === `step ${k}` ? { ...o, value: f(o.value as Look) } : o));
const viewOf = (trace: ReadonlyArray<Observation>, k: number) => (valueAt(trace, `step ${k}`) as Look).view;

const COMMON = { resolve, model, driver, timeout: 300_000 };
type Fixed = { name: string; history: History };
type Constructed = { name: string; enters: string[]; prefix: Step[]; end?: End };
const generated = (states: readonly string[], constructed: Constructed[], fixed: Fixed[] = [], arbitrary = historyArb) => ({
  arbitrary,
  ...split(states),
  runs: 20,
  fixedSeeds: [1],
  bases: 1,
  constructed: constructed.map((c) => ({ name: c.name, enters: c.enters, build: (g: History): History => ({ ...after(c.prefix)(g), ...(c.end ? { end: c.end } : {}) }) })),
  fixed,
});

// 見つけた欠陥の、いちばん小さい並び（図形やつまみを動かして元の場所で離すと、取り消しが1段積まれ、やり直し先が消えた）。
const MOVED_BACK_THEN_UNDO: Fixed = { name: "moved back, then undo", history: { zoom: 1, steps: [S("draw"), S("moveBack"), S("undo")] } };
const BACK_WHILE_REDO_PENDING: Fixed[] = [
  { name: "moved back while redo is pending", history: { zoom: 1, steps: [S("draw"), S("draw"), S("undo"), S("moveBack")] } },
  { name: "handle moved back while redo is pending", history: { zoom: 0.5, steps: [RECT, RECT, S("undo"), S("reshapeBack", 0, 3)] } },
  { name: "edge handle pulled out while redo is pending", history: { zoom: 1, steps: [S("draw", 0, 2), RECT, S("undo"), S("edgePull", 0, 1)] } },
];

// ── 法則 ─────────────────────────────────────────────────

const UNDO_STATES = [
  "undo",
  "undo via button",
  "undo via backspace",
  "nothing to undo",
  "undo key while typing",
  "undo via button while typing",
  "next image",
  "next image while typing",
  "undo while picked",
];
oracleProperty({
  id: "undo",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、⌘Z（帯のボタン、何も選んでいないときの ⌫ も同じ）は、直前に見た目を変えた操作の前の見た目にぴったり戻し、戻り先がなければ何も変えない。取り消しのボタンは、戻り先があるときだけ押せる。打っている途中の ⌘Z は入力欄に任せて注釈を変えず、帯のボタンは打った文字を確定してから取り消す。次の画像が届いたら、注釈も戻り先も捨てる。",
    authority: "docs/usage.md「取り消す / やり直す」; editor.test.tsx「⌘Z で新しいものから取り消し、⇧⌘Z で取り消した順の逆にやり直す」「帯のボタンでも取り消し・やり直しができ、できないときは押せなくなる」「打っているあいだは、道具・色・取り消し・コピーのキーを入力欄に任せる」「Go から次の画像が届いたら、それに替えて、注釈と取り消しの履歴を捨てる」「文字を打っている途中で次の画像が届いたら、打ちかけを捨てる」; 打っている途中の帯のボタンが文字を確定してから取り消すことは、2026-12-14 に togana が並びに足すよう指示した",
    limits: "図形がどこへ動くかは見ない（見た目が変わったかと、戻った先が前の見た目と同じかだけを見る）。重なった図形と、打ち直しの途中の取り消しは並びにない。次の画像は、いまの画像と同じ大きさのものだけ。",
  },
  histories: generated(UNDO_STATES, [
    { name: "undo of a change", enters: ["undo"], prefix: [RECT, RECT, S("undo", 0, 0)] },
    { name: "undo after a redo", enters: ["undo"], prefix: [RECT, S("undo", 0, 0), S("redo", 0, 0), S("undo", 0, 0)] },
    { name: "undo while picked", enters: ["undo while picked"], prefix: [RECT, RECT, S("undoPicked", 0, 0)] },
    { name: "undo by the button", enters: ["undo via button"], prefix: [RECT, S("undo", 0, 1)] },
    { name: "undo by backspace", enters: ["undo via backspace"], prefix: [RECT, S("undo", 0, 2)] },
    { name: "undo with nothing to undo", enters: ["nothing to undo"], prefix: [S("undo", 0, 0)] },
    { name: "undo key while typing", enters: ["undo key while typing"], prefix: [RECT, S("typeUndo", 0, 0, 0, AB)] },
    { name: "undo button while typing", enters: ["undo via button while typing"], prefix: [RECT, S("typeUndo", 0, 2, 0, AB)] },
    { name: "next image", enters: ["next image"], prefix: [RECT, RECT, S("undo"), S("next", 0, 0)] },
    { name: "next image while typing", enters: ["next image while typing"], prefix: [RECT, S("next", 0, 1, 0, AB)] },
  ], [MOVED_BACK_THEN_UNDO]),
  reached: reachedOf,
  check: (_, trace, expected) => checkSteps("undo", trace, expected, (e) => e.effect === "undo" || e.effect === "reset", ["canUndo"]),
  calibrations: [
    {
      name: "⌘Z が見た目を変えない",
      law: "undo",
      history: { constructed: "undo of a change" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, view: viewOf(trace, 2) })),
    },
    {
      name: "戻り先がないのに取り消しのボタンが押せる",
      law: "undo",
      history: { constructed: "undo with nothing to undo" },
      corrupt: (trace) => corruptStep(trace, 1, (l) => ({ ...l, canUndo: true })),
    },
    {
      name: "打っている途中に帯のボタンで取り消すと、打った文字が残る",
      law: "undo",
      history: { constructed: "undo button while typing" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, view: [...l.view, { kind: "text", text: "ab" }] })),
    },
    {
      name: "次の画像が届いても、前の注釈が残る",
      law: "undo",
      history: { constructed: "next image" },
      corrupt: (trace) => corruptStep(trace, 4, (l) => ({ ...l, view: viewOf(trace, 3) })),
    },
  ],
});

const REDO_STATES = ["redo", "redo via button", "nothing to redo", "redo discarded by a change", "redo key while typing", "redo via button while typing"];
oracleProperty({
  id: "redo",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、⇧⌘Z（帯のボタンも同じ）は、取り消した順の逆に見た目をたどって戻し、見た目を変える新しい操作は進み先を捨てる。やり直しのボタンは、進み先があるときだけ押せる。打っている途中の ⇧⌘Z は入力欄に任せ、帯のボタンは打った文字を確定してから（確定で進み先が消えれば、それ以上は進まない）やり直す。次の画像が届いたら、進み先も捨てる。",
    authority: "editor.test.tsx「⌘Z で新しいものから取り消し、⇧⌘Z で取り消した順の逆にやり直す」「押しただけと、画面で 3px に満たない動きでは…（3px 動かせば動き、やり直せるものは捨てる）」",
    limits: "取り消しの法則と同じ（図形がどこへ動くか、重なった図形、打ち直しの途中は見ない。次の画像は同じ大きさのものだけ）。",
  },
  histories: generated(REDO_STATES, [
    { name: "redo of an undo", enters: ["redo"], prefix: [RECT, S("undo"), S("redo", 0, 0)] },
    { name: "redo by the button", enters: ["redo via button"], prefix: [RECT, S("undo"), S("redo", 0, 1)] },
    { name: "redo with nothing to redo", enters: ["nothing to redo"], prefix: [S("redo", 0, 0)] },
    { name: "a change discards redo", enters: ["redo discarded by a change"], prefix: [RECT, S("undo"), RECT] },
    { name: "redo key while typing", enters: ["redo key while typing"], prefix: [RECT, S("undo"), S("typeUndo", 0, 1, 0, AB)] },
    { name: "redo button while typing", enters: ["redo via button while typing"], prefix: [RECT, S("undo"), S("typeUndo", 0, 3, 0, AB)] },
  ], BACK_WHILE_REDO_PENDING),
  reached: reachedOf,
  check: (_, trace, expected) => checkSteps("redo", trace, expected, (e) => e.effect === "redo", ["canRedo"]),
  calibrations: [
    {
      name: "⇧⌘Z が見た目を変えない",
      law: "redo",
      history: { constructed: "redo of an undo" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, view: viewOf(trace, 2) })),
    },
    {
      name: "打っている途中に帯のボタンでやり直すと、打った文字を確定せずに、捨てた先へ進む",
      law: "redo",
      history: { constructed: "redo button while typing" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, view: viewOf(trace, 1) })),
    },
    {
      name: "新しい変更のあともやり直しのボタンが押せる",
      law: "redo",
      history: { constructed: "a change discards redo" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, canRedo: true })),
    },
  ],
});

const NOOP_STATES = [
  "nudge",
  "click on empty",
  "moved back",
  "handle moved back",
  "edge shape pulled out",
  "edge handle pulled out",
  "same color",
  "same size",
  "retype unchanged",
  "add blank text",
  "text step at the end",
  "no-op while redo is pending",
  "text step on a shape",
  "text step on nothing",
  "slipped off a shape",
  "slipped onto a shape",
];
oracleProperty({
  id: "no-op",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement: "見た目を何も変えない操作は、どんな操作のあとでも、戻り先も進み先も変えない。だから次の ⌘Z は、その前に見た目を変えた操作を取り消す。",
    authority:
      "create-editor.ts の restyle「同じ色・太さを選び直しただけなら、取り消しの履歴を増やさない」と resizeText「端まで来て変わらなければ、取り消しの履歴を増やさない」; editor.test.tsx「押しただけと、画面で 3px に満たない動きでは動かさず、取り消しの履歴も変えない」「変えずに確定したら、取り消しの履歴を増やさない」; Decision by togana (GitHub togana), 2026-12-14: 図形やつまみを動かして元の場所で離す操作と、画像の端のつまみを外へ引いて形が変わらない操作も、見た目を変えない操作として扱い、取り消しの履歴を増やさない",
    limits: "見た目を変えない操作は、並びの組み立てが操作の中身から決める（押しただけ、2px の動き、動かして戻す、端の囲いを外へ引く、同じ色・大きさ、変えない打ち直し、空白だけの文字、端の段での ⌘−、図形のすぐ脇での押し離し、テキストを選んでいないときの ⌘+ / ⌘−）。それ以外の見た目を変えない操作は並びにない。",
  },
  histories: generated(NOOP_STATES, [
    { name: "nudge", enters: ["nudge"], prefix: [RECT, S("nudge")] },
    { name: "click on empty", enters: ["click on empty"], prefix: [S("tiny")] },
    { name: "move back", enters: ["moved back"], prefix: [RECT, S("moveBack")] },
    { name: "handle back", enters: ["handle moved back"], prefix: [RECT, S("reshapeBack", 0, 3)] },
    { name: "edge shape out", enters: ["edge shape pulled out"], prefix: [S("draw", 0, 2), S("edgePull", 0, 0)] },
    { name: "edge handle out", enters: ["edge handle pulled out"], prefix: [S("draw", 0, 2), S("edgePull", 0, 1)] },
    { name: "same color", enters: ["same color"], prefix: [RECT, S("recolor", 0, 0, 0)] },
    { name: "same size", enters: ["same size"], prefix: [RECT, S("resize", 0, 0, 1)] },
    { name: "retype unchanged", enters: ["retype unchanged"], prefix: [S("textAdd", 0, AB), S("retype", 0, 0, AB)] },
    { name: "blank text", enters: ["add blank text"], prefix: [S("textAdd", 0, BLANK)] },
    {
      name: "smallest text",
      enters: ["text step at the end"],
      prefix: [S("textAdd", 0, AB), S("resize", 0, 0, 0), S("textStep"), S("textStep"), S("textStep")],
    },
    { name: "nudge while redo is pending", enters: ["no-op while redo is pending"], prefix: [RECT, RECT, S("undo"), S("nudge")] },
    { name: "a text step on a rectangle", enters: ["text step on a shape"], prefix: [RECT, S("stepNothing", 0, 0, 1)] },
    { name: "a text step on nothing", enters: ["text step on nothing"], prefix: [RECT, S("stepNothing", 0, 1, 1)] },
    { name: "slipped off a rectangle", enters: ["slipped off a shape"], prefix: [RECT, S("beside", 0, 0)] },
    { name: "slipped onto a rectangle", enters: ["slipped onto a shape"], prefix: [RECT, S("beside", 0, 1)] },
  ], BACK_WHILE_REDO_PENDING),
  reached: reachedOf,
  check: (_, trace, expected) => checkSteps("no-op", trace, expected, (e) => e.effect === "noop" || e.effect === "change", ["canUndo", "canRedo"]),
  calibrations: [
    {
      name: "押しただけで、やり直し先が消える",
      law: "no-op",
      history: { constructed: "nudge while redo is pending" },
      corrupt: (trace) => corruptStep(trace, 4, (l) => ({ ...l, canRedo: false })),
    },
    {
      name: "押しただけで、見た目が変わる",
      law: "no-op",
      history: { constructed: "nudge" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, view: [] })),
    },
  ],
});

// ── 操作の結果 ─────────────────────────────────────────────

// 見えている図形と、見えるべき図形を比べる。座標と文字の大きさは端数の丸めのぶんだけ許す。
// 囲いの線の太さは数値を予測せず、同じ太さの番号どうしで同じ・小 < 中 < 大・画面で同じに見える（倍率を掛けると同じ）ことを見る。
const near = (a: unknown, b: number) => typeof a === "number" && Math.abs(a - b) < 0.002;
function sameShape(seen: Record<string, unknown>, want: View, palette: string[]): string | null {
  if (seen.kind !== want.kind) return `種類が ${String(seen.kind)}（${want.kind} であるべき）`;
  if (seen.color !== palette[want.color]) return `色が ${String(seen.color)}（帯の ${want.color + 1} 番目の ${palette[want.color]} であるべき）`;
  if (want.kind === "path") {
    const [tail, tip] = [seen.tail as number[], seen.tip as number[]];
    if (!near(tail?.[0], want.tail[0]) || !near(tail?.[1], want.tail[1]) || !near(tip?.[0], want.tip[0]) || !near(tip?.[1], want.tip[1])) {
      return `矢印が ${JSON.stringify([tail, tip])}（${JSON.stringify([want.tail, want.tip])} であるべき）`;
    }
  } else if (want.kind === "rect") {
    if (!near(seen.x, want.x) || !near(seen.y, want.y) || !near(seen.w, want.w) || !near(seen.h, want.h)) {
      return `囲いが ${JSON.stringify([seen.x, seen.y, seen.w, seen.h])}（${JSON.stringify([want.x, want.y, want.w, want.h])} であるべき）`;
    }
  } else {
    if (seen.text !== want.text) return `文字が ${JSON.stringify(seen.text)}（${JSON.stringify(want.text)} であるべき）`;
    if (!near(seen.x, want.x) || !near(seen.y, want.y)) return `文字の位置が ${JSON.stringify([seen.x, seen.y])}（${JSON.stringify([want.x, want.y])} であるべき）`;
    if (!near(seen.size, want.size)) return `文字の大きさが ${String(seen.size)}（${want.size} であるべき）`;
  }
  return null;
}

type Result = { zoom: number; views: View[][] };
function checkResult(trace: ReadonlyArray<Observation>, expected: Result): Verdict {
  const palette = valueAt(trace, "palette") as string[] | undefined;
  if (!palette) return violation("palette", "帯の色の観測がない", "result");
  const strokes = new Map<number, number>();
  const seen = looks(trace);
  for (let k = 0; k < seen.length; k++) {
    const at = `step ${k}`;
    const view = seen[k].view as Record<string, unknown>[];
    const want = expected.views[k];
    if (view.length !== want.length) return violation(at, `図形が ${view.length} 個（${want.length} 個であるべき）`, "result");
    for (let i = 0; i < want.length; i++) {
      const wrong = sameShape(view[i], want[i], palette);
      if (wrong) return violation(at, `${i + 1} 番目の図形の${wrong}`, "result");
      const w = want[i];
      if (w.kind === "rect") {
        const onScreen = (view[i].width as number) * expected.zoom;
        const before = strokes.get(w.size);
        if (before !== undefined && !near(onScreen, before)) return violation(at, `同じ太さの囲いで、線の太さが ${before} と ${onScreen}（画面の px）`, "result");
        strokes.set(w.size, onScreen);
      }
    }
  }
  const order = [...strokes].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < order.length; i++) {
    if (!(order[i][1] > order[i - 1][1])) return violation("strokes", `太さ ${order[i - 1][0] + 1} 番目の線（${order[i - 1][1]}）が、${order[i][0] + 1} 番目（${order[i][1]}）より細くない`, "result");
  }
  return pass;
}

const RESULT_STATES = [
  "draw",
  "move",
  "nudge by 3px",
  "reshape",
  "reshape by 3px",
  "recolor",
  "resize",
  "add text",
  "retype",
  "retype to blank",
  "text step",
  "text step at the end",
  "delete",
  "color while typing",
  "size while typing",
  "text step while typing",
  "color while retyping",
  "size while retyping",
];
const XY = TEXTS.indexOf("x y");
// 6つの囲いを描き、i 番目を i 番目の色にする（帯のどの色も、図形に使われる）。
const EVERY_COLOR = [0, 1, 2, 3, 4, 5].flatMap((i) => [RECT, S("recolor", i, 0, i)]);
// 3つの囲いを描き、i 番目を i 番目の太さにする。
const EVERY_SIZE = [0, 1, 2].flatMap((i) => [RECT, S("resize", i, 0, i)]);
oracleProperty({
  id: "result",
  resolve,
  driver,
  timeout: 300_000,
  model: (plan: Plan): Result => ({ zoom: plan.zoom, views: viewsOf(simulate(plan.history), plan.zoom) }),
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、画面の注釈は、操作が作ったとおりになる。A・R・T の道具で、押した点から離した点までの矢印、押した点と離した点を角にした囲い、押した点を1行目の縦の中央にした文字を作る。色は 1〜6（帯の赤・黄・緑・青・黒・白）、太さと文字の大きさは帯の小・中・大で選んだもの。文字を打っている途中（打ち直しを含む）に帯の色・太さや ⌘+ / ⌘− を使うと、その文字の色・大きさになる。選んだ図形はドラッグした分だけ動き、つまみをドラッグするとその端・角だけが動く。⌫ は選んだ図形だけを消し、打ち直しはその文字だけを替え、色・太さ・⌘+ / ⌘− は選んだ図形だけを変える（文字は1行目の上端を動かさずに大きさを変える）。位置は画像のピクセルで、画面での動きを表示の倍率で割ったもの。",
    authority:
      "docs/usage.md「スクリーンショット」の道具と操作の表、「図形を選んでいる間に色や太さを変えると、その図形も変わります」; editor.test.tsx「囲い: 押した所と離した所を角にした四角を描く」「打ち直している途中で色や大きさを替えると…（1行目の上端はそのままで、文字が大きくなる）」「打っている途中に押すと、打っている文字が1段ずつ大きく・小さくなる」、太さの小・中・大で文字は 16・24・36px（editor.test.tsx:729）",
    limits:
      "矢印の線の太さ（矢じりの大きさで決まる）と、文字の縁取りの色は見ない。囲いの線の太さは数値を見ず、同じ太さどうしで同じ・小 < 中 < 大・画面で同じに見えることだけを見る。重なった図形、マスの外への動き、画像の端で止まる動き（端の囲いを外へ引く場合を除く）、複数行の文字は並びにない。",
  },
  histories: generated(RESULT_STATES, [
    { name: "an arrow", enters: ["draw"], prefix: [S("draw", 0, 0, 3, 7)] },
    { name: "a moved rectangle", enters: ["move"], prefix: [RECT, S("move", 0, 0, 3, 5)] },
    { name: "a reshaped rectangle", enters: ["reshape"], prefix: [RECT, S("reshape", 0, 1, 3, 5)] },
    { name: "an arrow pulled by its tail", enters: ["reshape"], prefix: [ARROW, S("reshape", 0, 0, 3, 5)] },
    { name: "an arrow pulled by its tip", enters: ["reshape"], prefix: [ARROW, S("reshape", 0, 1, 3, 5)] },
    { name: "a recolored rectangle", enters: ["recolor"], prefix: [RECT, S("recolor", 0, 0, 3)] },
    { name: "a resized rectangle", enters: ["resize"], prefix: [RECT, S("resize", 0, 0, 2)] },
    { name: "a text", enters: ["add text"], prefix: [S("textAdd", 0, AB)] },
    { name: "a retyped text", enters: ["retype"], prefix: [S("textAdd", 0, AB), S("retype", 0, 0, XY)] },
    { name: "a text retyped to blank", enters: ["retype to blank"], prefix: [RECT, S("textAdd", 0, AB), S("retype", 0, 0, BLANK)] },
    { name: "a rectangle after a text retyped to blank", enters: ["retype to blank", "draw"], prefix: [S("textAdd", 0, AB), S("retype", 0, 0, BLANK), RECT] },
    { name: "a grown text", enters: ["text step"], prefix: [S("textAdd", 0, AB), S("textStep", 0, 1)] },
    { name: "one of two deleted", enters: ["delete"], prefix: [RECT, RECT, S("delete")] },
    { name: "a moved text", enters: ["move"], prefix: [S("textAdd", 0, AB), S("move", 0, 0, 3, 5)] },
    { name: "a rectangle moved by 3px", enters: ["nudge by 3px"], prefix: [RECT, S("nudge", 0, 1)] },
    { name: "a corner moved by 3px", enters: ["reshape by 3px"], prefix: [RECT, S("reshape", 0, 1, 0, 3)] },
    { name: "every color", enters: ["recolor"], prefix: EVERY_COLOR },
    { name: "every size", enters: ["resize"], prefix: EVERY_SIZE },
    { name: "a text shrunk past the smallest", enters: ["text step at the end"], prefix: [S("textAdd", 0, AB), ...Array.from({ length: 6 }, () => S("textStep"))] },
    { name: "a text colored while typing", enters: ["color while typing"], prefix: [S("typeStyle", 0, 0, 4, AB)] },
    { name: "a text sized while typing", enters: ["size while typing"], prefix: [S("typeStyle", 0, 2, 2, AB)] },
    { name: "a text stepped while typing", enters: ["text step while typing"], prefix: [S("typeStyle", 0, 6, 0, AB)] },
    { name: "a text colored while retyping", enters: ["color while retyping"], prefix: [S("textAdd", 0, AB), S("typeStyle", 0, 1, 1, XY)] },
    { name: "a text sized while retyping", enters: ["size while retyping"], prefix: [S("textAdd", 0, AB), S("typeStyle", 0, 3, 2, XY)] },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => checkResult(trace, expected),
  calibrations: [
    {
      name: "動かしたテキストが、元の場所のまま",
      law: "result",
      history: { constructed: "a moved text" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, view: viewOf(trace, 1) })),
    },
    {
      name: "動かした囲いが 1px ずれる",
      law: "result",
      history: { constructed: "a moved rectangle" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, view: l.view.map((d, i) => (i === 0 ? { ...(d as object), x: ((d as { x: number }).x) + 1 } : d)) })),
    },
    {
      name: "色を替えた囲いが、前の色のまま",
      law: "result",
      history: { constructed: "a recolored rectangle" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, view: viewOf(trace, 1) })),
    },
    {
      name: "2つのうち1つを消すと、両方消える",
      law: "result",
      history: { constructed: "one of two deleted" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, view: [] })),
    },
    {
      name: "打っている途中に替えた色が、確定した文字に付かない",
      law: "result",
      history: { constructed: "a text colored while typing" },
      corrupt: (trace) => {
        const red = (valueAt(trace, "palette") as string[])[0];
        return corruptStep(trace, 1, (l) => ({ ...l, view: l.view.map((d) => ({ ...(d as object), color: red })) }));
      },
    },
    {
      name: "小の囲いが、中と同じ太さで描かれる",
      law: "result",
      history: { constructed: "every size" },
      corrupt: (trace) =>
        corruptStep(trace, 6, (l) => ({ ...l, view: l.view.map((d, i) => (i === 0 ? { ...(d as object), width: (l.view[1] as { width: number }).width } : d)) })),
    },
  ],
});

// 帯の案内のうち、マウスの下のものについての案内と、それを示すカーソル。
const GRAB_HINTS = ["ドラッグ動かす", "ドラッグ端を動かす", "ドラッグ大きさを変える", "ダブルクリック打ち直す"];
const GRAB_CURSORS = ["move", "grab", "nwse-resize", "nesw-resize"];
type Pointing = { hints: string; cursor: string };
function checkPointer(trace: ReadonlyArray<Observation>): Verdict {
  for (const o of trace) {
    if (!o.checkpoint.startsWith("pointer ")) continue;
    const { shown, fresh } = o.value as { shown: Pointing; fresh: Pointing };
    const stale = GRAB_HINTS.find((h) => shown.hints.includes(h) && !fresh.hints.includes(h));
    if (stale) return violation(o.checkpoint, `帯の案内が「${stale}」と出ているが、マウスの下にそれはない（マウスを動かし直すと「${fresh.hints}」）`, "pointer");
    if (GRAB_CURSORS.includes(shown.cursor) && shown.cursor !== fresh.cursor) {
      return violation(o.checkpoint, `カーソルが ${shown.cursor} だが、マウスの下にそれはない（マウスを動かし直すと ${fresh.cursor}）`, "pointer");
    }
  }
  return pass;
}

// 見つけた欠陥の、いちばん小さい並び（マウスの下の図形が消えたのに、案内とカーソルがそれを示し続けた）。
const POINTER_FIXED: Fixed[] = [
  { name: "the grabbed one of two deleted", history: { zoom: 1, steps: [RECT, RECT, S("delete")] } },
  { name: "a held corner undone away", history: { zoom: 0.5, steps: [RECT, S("reshapeBack", 0, 3), S("undo")] } },
  // 動かしている途中の esc で、図形が元の場所へ戻った（マウスはそのまま）。
  { name: "esc while dragging an arrow", history: { zoom: 1, steps: [S("draw"), S("escDrag", 0, 0, 0, 8932)] } },
  // 線の太い、端の囲いを動かしている途中で esc を押し、画像の外で離した（離した所は、線からちょうど 10px）。
  { name: "esc while dragging, let go outside the image", history: { zoom: 1, steps: [S("draw", 0, 2), S("resize", 0, 0, 2), S("escDrag", 0, 0, 1)] } },
];
oracleProperty({
  id: "pointer",
  resolve,
  driver: mouseDriver,
  timeout: 300_000,
  model: () => null,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、帯の案内の「ドラッグ 動かす / 端を動かす / 大きさを変える」「ダブルクリック 打ち直す」と、動かす・つかむ・大きさを変えるカーソルは、そのときマウスの下にある図形やつまみのことだけを言う。マウスを動かさずに、消す・取り消す・やり直す・確定するなどで図形が変わっても、もうマウスの下にないもののことは言わない。",
    authority:
      "editor.test.tsx「つかめる図形の上にマウスを置くと、動かせることを案内とカーソルで示す。外れると消える」「図形の上にマウスを置いたまま次の画像が届いたり、閉じたりしたら、案内とカーソルを戻す」; 片側だけ（出ていないものを出せとは言わない）にしたのは、委ねられた判断",
    limits:
      "マウスの下に図形が来たのに案内やカーソルが出ていない場合は、法則 resting が受け持つ。マウスを動かし直したときの読みを正しいものとする（マウスの下の判定そのものは、つかめる図形のテストが受け持つ）。マウスは、押す前とダブルクリックの前に、ボタンを押さずにその場所へ動く。",
  },
  histories: generated(["delete", "undo", "redo", "retype", "slipped off a shape"], [
    { name: "slipped off a rectangle", enters: ["slipped off a shape"], prefix: [RECT, S("beside", 0, 0)] },
    { name: "a deleted shape", enters: ["delete"], prefix: [RECT, RECT, S("delete")] },
    { name: "an undo", enters: ["undo"], prefix: [RECT, S("reshapeBack", 0, 3), S("undo")] },
    { name: "a redo", enters: ["redo"], prefix: [RECT, S("undo"), S("redo")] },
    { name: "a retype", enters: ["retype"], prefix: [S("textAdd", 0, AB), S("retype", 0, 0, XY)] },
  ], POINTER_FIXED),
  reached: reachedOf,
  check: (_, trace) => checkPointer(trace),
  calibrations: [
    {
      name: "マウスの下に何もないのに、「ドラッグ 動かす」と出ている",
      law: "pointer",
      history: { constructed: "a redo" },
      corrupt: (trace) =>
        trace.map((o) => {
          if (!o.checkpoint.startsWith("pointer ")) return o;
          const v = o.value as { shown: Pointing; fresh: Pointing };
          return v.fresh.hints.includes("ドラッグ動かす") ? o : { ...o, value: { ...v, shown: { ...v.shown, hints: v.shown.hints + "ドラッグ動かす" } } };
        }),
    },
    {
      name: "マウスの下に何もないのに、カーソルが動かす形",
      law: "pointer",
      history: { constructed: "a redo" },
      corrupt: (trace) =>
        trace.map((o) => {
          if (!o.checkpoint.startsWith("pointer ")) return o;
          const v = o.value as { shown: Pointing; fresh: Pointing };
          return v.fresh.cursor === "move" ? o : { ...o, value: { ...v, shown: { ...v.shown, cursor: "move" } } };
        }),
    },
  ],
});

// カーソルの法則のモデル: 操作ごとの、注釈と道具。
type CursorExpected = { shapes: Shape[][]; tools: string[] };
const cursorModel = (plan: Plan): CursorExpected => {
  const planned = simulate(plan.history);
  return { shapes: [[], ...planned.map((p) => (p.shapes ?? []) as Shape[])], tools: [FIRST_PICKED.tool, ...planned.map((p) => p.picked?.tool ?? FIRST_PICKED.tool)] };
};
// 囲いの角を引くカーソルの向き。左上と右下の角は ＼（nwse）、右上と左下の角は ／（nesw）。
// マウスの下の角は、マウスにいちばん近い角（同じ近さで向きが違う角があれば、どちらでもよい）。
function cornerCursors(shapes: Shape[], [x, y]: [number, number]): string[] {
  let best = Infinity;
  let found = new Set<string>();
  for (const shape of shapes) {
    if (shape.kind !== "rect") continue;
    const xs = [Math.min(shape.x, shape.x + shape.w), Math.max(shape.x, shape.x + shape.w)];
    const ys = [Math.min(shape.y, shape.y + shape.h), Math.max(shape.y, shape.y + shape.h)];
    for (const [i, cx] of xs.entries()) {
      for (const [j, cy] of ys.entries()) {
        const d = Math.hypot(cx - x, cy - y);
        const cursor = i === j ? "nwse-resize" : "nesw-resize";
        if (d < best - 1e-6) [best, found] = [d, new Set([cursor])];
        else if (d <= best + 1e-6) found.add(cursor);
      }
    }
  }
  return [...found];
}
function cursorsFor(hints: string, shapes: Shape[], tool: string, at: [number, number]): string[] | null {
  const idle = tool === "text" ? "text" : "crosshair";
  if (hints.includes("入力をやめる")) return null;
  if (hints.includes("ドラッグ端を動かす")) return ["grab"];
  if (hints.includes("ドラッグ大きさを変える")) return cornerCursors(shapes, at);
  if (hints.includes("ドラッグ動かす") || hints.includes("ダブルクリック打ち直す")) return ["move"];
  // 選んでいる間は、図形の上でも「動かす」の案内が出ないので、どちらでもよい。
  if (hints.includes("選ぶのをやめる")) return ["move", idle];
  return [idle];
}
function checkCursor(trace: ReadonlyArray<Observation>, expected: CursorExpected): Verdict {
  for (const o of trace) {
    if (!o.checkpoint.startsWith("pointer ")) continue;
    const k = Number(o.checkpoint.slice("pointer ".length));
    const { shown, fresh, at } = o.value as { shown: Pointing; fresh: Pointing; at: [number, number] };
    for (const [when, p] of [["そのまま", shown], ["マウスを動かし直すと", fresh]] as const) {
      const want = cursorsFor(p.hints, expected.shapes[k], expected.tools[k], at);
      if (want && !want.includes(p.cursor)) {
        return violation(o.checkpoint, `${when}、帯の案内は「${p.hints}」なのに、カーソルが ${p.cursor}（${want.join(" か ")} であるべき）`, "cursor");
      }
    }
  }
  return pass;
}
// 1つ目の観測だけ、カーソルを替える。
const recursor = (checkpoint: string, which: "shown" | "fresh", cursor: string) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => {
    if (o.checkpoint !== checkpoint) return o;
    const v = o.value as { shown: Pointing; fresh: Pointing };
    return { ...o, value: { ...v, [which]: { ...v[which], cursor } } };
  });

oracleProperty({
  id: "cursor",
  resolve,
  driver: mouseDriver,
  timeout: 300_000,
  model: cursorModel,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、画像の上のカーソルは、帯の案内が言うマウスの下のものに合う。矢印の端の上ならつかむ形、囲いの角の上なら角を引く向きの斜めの矢印（左上と右下の角は ＼、右上と左下の角は ／）、図形の上（「ドラッグ 動かす」か「ダブルクリック 打ち直す」）なら動かす形、何もなければ、いまの道具の形（テキストなら文字を打つ形、矢印と囲いなら十字）。",
    authority:
      "create-editor.ts のカーソルのコメント「つまみの上では形を変える向き、図形の上では動かす形にする」; editor.test.tsx「つかめる図形の上にマウスを置くと、動かせることを案内とカーソルで示す」「テキストの道具のあいだだけ、画像の上のカーソルを文字用にする」「囲いの角をつかむと、向かいの角を残して大きさが変わる。カーソルは角の向きに合わせる」「角を向かいの角の先まで引くと、裏返った囲いになる。カーソルも見た目の向きに合わせる」; マウスの下を帯の案内で決めるのは、委ねられた判断",
    limits:
      "マウスの下に何があるかの判定そのもの（どこまで近ければ図形の上か）は問わず、帯の案内を正しいものとする。選んでいる間は、図形の上でも「動かす」の案内が出ないので、動かす形かいまの道具の形かは問わない。文字を打っている間のカーソルは問わない。マウスを動かさずに読んだときと、動かし直して読んだときの両方を見る。",
  },
  histories: generated(["draw", "reshape", "move", "tool button"], [
    { name: "a drawn rectangle", enters: ["draw"], prefix: [RECT] },
    { name: "a reshaped top-right corner", enters: ["reshape"], prefix: [RECT, S("reshape", 0, 1)] },
    { name: "a drawn arrow", enters: ["draw"], prefix: [S("draw", 0, 0, 3, 7)] },
    { name: "a moved rectangle", enters: ["move"], prefix: [RECT, S("move")] },
    { name: "the text tool", enters: ["tool button"], prefix: [S("tiny"), S("pick", 0, 0, 2)] },
  ], [
    { name: "a reshaped bottom-left corner at half zoom", history: { zoom: 0.5, steps: [RECT, S("reshape", 0, 2)] } },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => checkCursor(trace, expected),
  calibrations: [
    { name: "右下の角なのに、／ の矢印", law: "cursor", history: { constructed: "a drawn rectangle" }, corrupt: recursor("pointer 1", "fresh", "nesw-resize") },
    { name: "右上の角なのに、＼ の矢印", law: "cursor", history: { constructed: "a reshaped top-right corner" }, corrupt: recursor("pointer 2", "fresh", "nwse-resize") },
    { name: "左下の角なのに、＼ の矢印（倍率が半分）", law: "cursor", history: { fixed: "a reshaped bottom-left corner at half zoom" }, corrupt: recursor("pointer 2", "fresh", "nwse-resize") },
    { name: "矢印の端なのに、動かす形", law: "cursor", history: { constructed: "a drawn arrow" }, corrupt: recursor("pointer 1", "fresh", "move") },
    { name: "図形の上なのに、十字", law: "cursor", history: { constructed: "a moved rectangle" }, corrupt: recursor("pointer 2", "fresh", "crosshair") },
    { name: "テキストの道具なのに、十字", law: "cursor", history: { constructed: "the text tool" }, corrupt: recursor("pointer 2", "shown", "crosshair") },
  ],
});

// 閉じ方とコピーの法則のモデル: esc で何かをやめた操作の番号。どの閉じ方でも、コピーしてから閉じる。
const ESC_LABELS = ["esc while drawing", "esc while dragging", "esc while reshaping", "esc while typing", "esc while retyping"];
type Closing = { escapes: number[]; end?: End };
const closing = (plan: Plan): Closing => ({
  end: plan.history.end,
  escapes: simulate(plan.history).flatMap((s, i) => (s.labels.some((l) => ESC_LABELS.includes(l)) ? [i + 1] : [])),
});
type Sent = { closed: number[]; sent: string[] };
const COPY_POST = "POST /plugin/screenshot/copy";
function checkClosing(trace: ReadonlyArray<Observation>, expected: Closing): Verdict {
  for (const o of trace) {
    if (!o.checkpoint.startsWith("sent ") && o.checkpoint !== "held") continue;
    const v = o.value as Sent;
    if (v.closed.length || v.sent.length) return violation(o.checkpoint, `並びの途中で閉じた・送った（閉じた ${JSON.stringify(v.closed)}、送った ${JSON.stringify(v.sent)}）`, "closing");
  }
  const seen = looks(trace);
  for (const k of expected.escapes) {
    const verdict = differs(`step ${k}`, "closing", seen[k]?.view, seen[k - 1]?.view, "esc で途中のものをやめたのに、見た目が変わった");
    if (verdict) return verdict;
  }
  if (expected.end === "menu copy") {
    const verdict = differs("menu", "closing", valueAt(trace, "menu"), { prevented: true }, "メニューのコピーで、ブラウザのふつうのコピーを止めていない");
    if (verdict) return verdict;
  }
  const end = valueAt(trace, "end") as (Sent & { latest: number; size: { width: number; height: number } | null }) | undefined;
  if (!end) return violation("end", "閉じなかった", "closing");
  const want = { closed: [end.latest], sent: [COPY_POST], size: { width: SHOT.width, height: SHOT.height } };
  return differs("end", "closing", { closed: end.closed, sent: end.sent, size: end.size }, want, "コピーを1回送ってから、いまの画像を1回閉じるべき") ?? pass;
}

oracleProperty({
  id: "closing",
  resolve,
  driver: endingDriver,
  timeout: 300_000,
  model: closing,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな操作の並びでも、注釈画面は途中で閉じず、何も送らない。並びのあとに ↵・⌘C（メニューのコピーとして届いても）・帯のコピーのボタン・esc を押すと、注釈を入れた画像を元の解像度で1回だけ送ってから、いまの画像を1回だけ閉じる。メニューのコピーは、ブラウザのふつうのコピーを止める。押しっぱなしの ↵ の繰り返しでは何もしない。esc は、いちばん内側のものだけをやめる: 引いている・動かしている・形を変えている途中ならそれを（元のままにして）、打っている途中なら打ちかけを（打ち直しなら元の文字のまま）、選んでいれば選ぶのを。どれもないときだけ、コピーして閉じる。",
    authority:
      "docs/usage.md「スクリーンショット」の操作表「コピーして閉じる ↵ か ⌘C か esc」、「コピーするのは元の解像度の画像です」; editor.test.tsx「押しっぱなしの ↵ と…ではコピーしない」「引いている途中の esc は、引くのをやめるだけで、閉じない」「動かしている途中の esc は、元の場所に戻すだけで、閉じない」「変えている途中の esc は、元の形に戻すだけで、閉じない」「esc は入力をやめるだけで、閉じない。打った文字は残さない」「esc は打ち直すのをやめて、元の文字に戻す」「esc は選ぶのをやめるだけで、閉じない。もう一度押すと閉じる」",
    limits:
      "送るのに失敗した場合と、送っている最中の操作（Go への呼び出しは、テストの Go の代わりでは、いつも成功する）、画像を受け取れていないときの esc、Go からの「閉じる」は並びにない。コピーされる注釈の中身は、コピーの法則が受け持つ。",
  },
  histories: generated(
    ["esc while drawing", "esc while dragging", "esc while reshaping", "esc while typing", "esc while retyping", ...ENDS.map((e) => `closed by ${e}`)],
    [
      { name: "esc while drawing", enters: ["esc while drawing"], prefix: [S("escDraw")] },
      { name: "esc while dragging", enters: ["esc while dragging"], prefix: [RECT, S("escDrag")] },
      { name: "esc while reshaping", enters: ["esc while reshaping"], prefix: [RECT, S("escDrag", 0, 1, 5, 7)] },
      { name: "esc while typing", enters: ["esc while typing"], prefix: [S("escType", 0, 0, 0, AB)] },
      { name: "esc while retyping", enters: ["esc while retyping"], prefix: [S("textAdd", 0, AB), S("escRetype", 0, 0, XY)] },
      ...ENDS.map((end) => ({ name: `ends: ${end}`, enters: [`closed by ${end}`], prefix: [RECT], end })),
    ],
    ENDS.map((end) => ({ name: `closed by ${end}`, history: { zoom: 0.5, steps: [RECT, S("textAdd", 0, AB)], end } })),
    endedArb,
  ),
  reached: reachedOf,
  check: (_, trace, expected) => checkClosing(trace, expected),
  calibrations: [
    {
      name: "esc で、コピーを送らずに閉じた",
      law: "closing",
      history: { fixed: "closed by esc" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "end" ? { ...o, value: { ...(o.value as object), sent: [], size: null } } : o)),
    },
    {
      name: "メニューのコピーで、ブラウザのふつうのコピーも起きる",
      law: "closing",
      history: { fixed: "closed by menu copy" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "menu" ? { ...o, value: { prevented: false } } : o)),
    },
    {
      name: "↵ で、縮めて出しているままの大きさの画像を送った",
      law: "closing",
      history: { fixed: "closed by enter" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "end" ? { ...o, value: { ...(o.value as object), size: { width: 400, height: 300 } } } : o)),
    },
    {
      name: "引いている途中の esc で閉じた",
      law: "closing",
      history: { constructed: "esc while drawing" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "sent 1" ? { ...o, value: { ...(o.value as Sent), closed: [1] } } : o)),
    },
    {
      name: "打ち直しの途中の esc で、打ちかけの文字が残る",
      law: "closing",
      history: { constructed: "esc while retyping" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, view: l.view.map((d) => ({ ...(d as object), text: "x y" })) })),
    },
  ],
});

// 帯の道具・色・太さの名前（docs/usage.md の道具の表と「色を変える（赤・黄・緑・青・黒・白）」、帯の小・中・大）。
const TOOL_NAMES: Record<(typeof TOOL_IDS)[number], string> = { arrow: "矢印", rect: "囲い", text: "テキスト" };
const COLOR_NAMES = ["赤", "黄", "緑", "青", "黒", "白"];
const SIZE_NAMES = ["小", "中", "大"];
const pickedModel = (plan: Plan) =>
  [FIRST_PICKED, ...simulate(plan.history).map((s) => s.picked!)].map((p) => ({ tool: TOOL_NAMES[p.tool], color: COLOR_NAMES[p.color], size: SIZE_NAMES[p.size] }));
oracleProperty({
  id: "picked",
  resolve,
  driver,
  timeout: 300_000,
  model: pickedModel,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、帯で押されている道具・色・太さは、最後に選んだもの。道具は A・R・T か道具のボタン、色は 1〜6 か色のボタン、太さは太さのボタンで選ぶ（打っている途中の帯のボタンも選んだことになる）。はじめは矢印・赤・中。図形を選んだり、動かしたり、取り消したりしても、次の画像が届いても変わらない。文字を打っているあいだの A・R・T・1〜6 は入力欄のもので、帯は替わらない。道具のボタンには互いに違う絵があり、道具・色・太さのボタンには名前がある。",
    authority:
      "docs/usage.md「スクリーンショット」の道具と操作の表; editor.test.tsx「帯には、道具・色・太さ・やり直し・コピーが並ぶ。はじめは矢印・赤・中」「ボタンを押すと、道具・色・太さが替わる」「A・R・T で道具を、1〜6 で色を替える」「打っているあいだは、道具・色・取り消し・コピーのキーを入力欄に任せる」; 図形を選んでも帯が替わらないことは、いまの画面の動き（委ねられた判断で約束にした）; Decision by togana (GitHub togana), 2026-12-25: 道具の絵が互いに違うことと、ボタンに名前があることも約束にする",
    limits: "道具の絵が、その道具に見えるかどうかは見ない。修飾キーつきのキーと、かな入力のキーは並びにない（editor.test.tsx が受け持つ）。",
  },
  histories: generated(["tool button", "color button", "size button", "tool and color keys while typing", "recolor", "next image"], [
    { name: "a tool button", enters: ["tool button"], prefix: [S("pick", 0, 0, 2)] },
    { name: "a color button", enters: ["color button"], prefix: [S("pick", 0, 1, 4)] },
    { name: "a size button", enters: ["size button"], prefix: [S("pick", 0, 2, 0)] },
    { name: "keys while typing", enters: ["tool and color keys while typing"], prefix: [S("typeKeys", 0, 3, 0, AB)] },
    { name: "a color key on a shape", enters: ["recolor"], prefix: [RECT, S("recolor", 0, 0, 3)] },
    { name: "picks kept across the next image", enters: ["next image"], prefix: [S("pick", 0, 1, 2), S("pick", 0, 2, 2), S("next")] },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => {
    const bar = valueAt(trace, "bar") as Bar;
    const names = differs("bar", "picked", { tools: bar.tools.map((t) => t.name), colors: bar.colors, sizes: bar.sizes }, { tools: TOOL_IDS.map((id) => TOOL_NAMES[id]), colors: COLOR_NAMES, sizes: SIZE_NAMES }, "帯のボタンの名前が違う");
    if (names) return names;
    const glyphs = bar.tools.map((t) => t.glyph);
    if (glyphs.includes("") || new Set(glyphs).size !== glyphs.length) return violation("bar", `道具のボタンに絵がないか、同じ絵がある: ${JSON.stringify(glyphs)}`, "picked");
    const seen = looks(trace);
    for (let k = 0; k < seen.length; k++) {
      const verdict = differs(`step ${k}`, "picked", seen[k].picked, expected[k], "帯で押されているものが、最後に選んだものと違う");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    {
      name: "囲いのボタンに絵がない",
      law: "picked",
      history: { constructed: "a tool button" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "bar" ? { ...o, value: { ...(o.value as Bar), tools: (o.value as Bar).tools.map((t, i) => (i === 1 ? { ...t, glyph: "" } : t)) } } : o)),
    },
    {
      name: "矢印と囲いのボタンが、同じ絵になっている",
      law: "picked",
      history: { constructed: "a tool button" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "bar" ? { ...o, value: { ...(o.value as Bar), tools: (o.value as Bar).tools.map((t) => ({ ...t, glyph: "M0 0" })) } } : o)),
    },
    {
      name: "黄のボタンに名前がない",
      law: "picked",
      history: { constructed: "a tool button" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "bar" ? { ...o, value: { ...(o.value as Bar), colors: (o.value as Bar).colors.map((c) => (c === "黄" ? "" : c)) } } : o)),
    },
    {
      name: "色のボタンを押しても、帯の色が替わらない",
      law: "picked",
      history: { constructed: "a color button" },
      corrupt: (trace) => corruptStep(trace, 1, (l) => ({ ...l, picked: { ...l.picked, color: "赤" } })),
    },
    {
      name: "打っている途中の道具のキーで、帯の道具が替わる",
      law: "picked",
      history: { constructed: "keys while typing" },
      corrupt: (trace) => corruptStep(trace, 1, (l) => ({ ...l, picked: { ...l.picked, tool: "矢印" } })),
    },
  ],
});

// 帯の案内のうち、マウスの下のもの（マウスの下のものの法則が受け持つ）を除いた、いまできることの案内。
// 打っている途中は確定・改行・大きさ・入力をやめる。選んでいるときは、テキストなら大きさ、ほかは色、それと消す・選ぶのをやめる。
// どちらでもないときは、コピーして閉じる・取り消せるなら取り消す・閉じる。
const withoutPointer = (hints: string) => GRAB_HINTS.reduce((h, g) => h.split(g).join(""), hints);
function hintsFor(p: Peek): string {
  if (p.editing) return "↵確定⇧↵改行⌘+ ⌘−大きさesc入力をやめる";
  if (p.selected) return `↵コピーして閉じる${p.selected === "text" ? "⌘+ ⌘−大きさ" : "1〜6色を変える"}⌫消すesc選ぶのをやめる`;
  return `↵コピーして閉じる${p.canUndo ? "⌘Z取り消す" : ""}esc閉じる`;
}
type HintsExpected = { steps: string[]; peeks: Record<string, string> };
const hintsModel = (plan: Plan): HintsExpected => {
  const planned = simulate(plan.history);
  const flags = expectations(planned);
  return {
    steps: [hintsFor({ editing: false, selected: null, canUndo: false }), ...flags.map((f) => hintsFor({ editing: false, selected: null, canUndo: f.canUndo }))],
    peeks: Object.fromEntries(planned.flatMap((s, i) => (s.peek ? [[`peek ${i + 1}`, hintsFor(s.peek)]] : []))),
  };
};
oracleProperty({
  id: "hints",
  resolve,
  driver,
  timeout: 300_000,
  model: hintsModel,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな操作の並びの、どの時点でも、帯の案内は、いまできることを言う。打っている途中は「↵ 確定」「⇧↵ 改行」「⌘+ ⌘− 大きさ」「esc 入力をやめる」。図形を選んでいるときは「↵ コピーして閉じる」、テキストなら「⌘+ ⌘− 大きさ」・ほかの図形なら「1〜6 色を変える」、「⌫ 消す」「esc 選ぶのをやめる」。取り消すかやり直すと、選ぶのをやめる。どちらでもないときは「↵ コピーして閉じる」、取り消せるときだけ「⌘Z 取り消す」、「esc 閉じる」。マウスの下のものについての案内は、マウスの下のものの法則が受け持つ。",
    authority:
      "editor.test.tsx の案内の決まった文（PLAIN・DRAWN・SELECTED など）と「テキストを選んでいるときは、色の代わりに大きさの案内を出す」「取り消すと、選ぶのをやめる」、打っている途中の案内のテスト; Decision by togana (GitHub togana), 2026-12-25: 取り消すかやり直すと選ぶのをやめることを約束にする; 取り消せるかどうかは、取り消しの法則と同じモデルで決める",
    limits: "送っている最中と、コピーに失敗した理由を出している間の帯は見ない。案内の並び順は、いまの画面の順を約束にした（委ねられた判断）。",
  },
  histories: generated(["select a shape", "select a text", "add text", "retype", "undo", "draw", "delete", "undo while picked", "redo while picked"], [
    { name: "an undo while picked", enters: ["undo while picked"], prefix: [RECT, RECT, S("undoPicked", 0, 0)] },
    { name: "a redo while picked", enters: ["redo while picked"], prefix: [RECT, RECT, S("undo"), S("undoPicked", 0, 1)] },
    { name: "a selected rectangle", enters: ["select a shape"], prefix: [RECT, S("select")] },
    { name: "a selected text", enters: ["select a text"], prefix: [S("textAdd", 0, AB), S("select")] },
    { name: "typing", enters: ["add text"], prefix: [S("textAdd", 0, AB)] },
    { name: "retyping", enters: ["retype"], prefix: [S("textAdd", 0, AB), S("retype", 0, 0, XY)] },
    { name: "undo to nothing", enters: ["undo", "draw"], prefix: [RECT, S("undo")] },
    { name: "one of two deleted", enters: ["delete"], prefix: [RECT, RECT, S("delete")] },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => {
    const seen = looks(trace);
    for (let k = 0; k < seen.length; k++) {
      const verdict = differs(`step ${k}`, "hints", withoutPointer(seen[k].hints), expected.steps[k], "帯の案内が、いまできることと違う");
      if (verdict) return verdict;
    }
    for (const [at, want] of Object.entries(expected.peeks)) {
      const got = valueAt(trace, at);
      const hints = (got as { hints?: unknown } | undefined)?.hints;
      const verdict = differs(at, "hints", typeof hints === "string" ? withoutPointer(hints) : got, want, "操作の途中の帯の案内が、いまできることと違う");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    {
      name: "テキストを選んでいるのに、色を変える案内が出る",
      law: "hints",
      history: { constructed: "a selected text" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 2" ? { ...o, value: { ...(o.value as object), hints: "↵コピーして閉じる1〜6色を変える⌫消すesc選ぶのをやめる" } } : o)),
    },
    {
      name: "取り消せないのに、取り消す案内が出る",
      law: "hints",
      history: { constructed: "undo to nothing" },
      corrupt: (trace) => corruptStep(trace, 2, (l) => ({ ...l, hints: "↵コピーして閉じる⌘Z取り消すesc閉じる" })),
    },
    {
      name: "取り消しても、図形を選んだままになる",
      law: "hints",
      history: { constructed: "an undo while picked" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 3" ? { ...o, value: { ...(o.value as object), hints: "↵コピーして閉じる1〜6色を変える⌫消すesc選ぶのをやめる" } } : o)),
    },
    {
      name: "選んだ図形を消したのに、選んでいる案内が残る",
      law: "hints",
      history: { constructed: "one of two deleted" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, hints: "↵コピーして閉じる1〜6色を変える⌫消すesc選ぶのをやめる" })),
    },
  ],
});

// キャンバスの印。選んでいる図形には選んだ印、マウスの下のつかめる図形にはつまみ。ほかには何もなく、コピーにも入らない。
// つまみの丸の半径は画面で 4.5px（画像のピクセルでは 4.5 ÷ 表示の倍率）。
const KNOB_ON_SCREEN = 4.5;
// テストの canvas は、1文字の幅を文字の大きさの半分と測る（test/canvas.ts）。
const measured = (line: string, size: number) => ([...line].length * size) / 2;
function knobsOf(shape: Shape, zoom: number): Mark[] {
  const r = KNOB_ON_SCREEN / zoom;
  if (shape.kind === "arrow") return [{ kind: "knob", x: shape.x1, y: shape.y1, r }, { kind: "knob", x: shape.x2, y: shape.y2, r }];
  if (shape.kind === "rect") {
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]];
    return corners.map(([cx, cy]) => ({ kind: "knob", x: shape.x + cx * shape.w, y: shape.y + cy * shape.h, r }));
  }
  return [];
}
// 選んだ印。矢印と囲いはすべての端・角のつまみ、テキストは文字の行の箱を、つまみの半径だけ広げた点線の四角。
function selectionOf(shape: Shape, zoom: number): Mark[] {
  if (shape.kind !== "text") return knobsOf(shape, zoom);
  const r = KNOB_ON_SCREEN / zoom;
  const size = shape.px / zoom;
  const lines = shape.text.split("\n");
  const width = Math.max(...lines.map((l) => measured(l, size)));
  return [{ kind: "frame", x: shape.x - r, y: shape.y - r, w: width + r * 2, h: lines.length * size * LINE + r * 2 }];
}
// 描いた順は約束にしない。
const markSet = (marks: Mark[]) => round(marks).map((m) => JSON.stringify(m)).sort();
const sameMarks = (a: Mark[], b: Mark[]) => JSON.stringify(markSet(a)) === JSON.stringify(markSet(b));
// つかめる図形の上にマウスがあるときの案内（テキストの上なら、打ち直すの案内も出る）。
const overHandles = (hints: string) => ["ドラッグ端を動かす", "ドラッグ大きさを変える"].some((h) => hints.includes(h)) || (hints.includes("ドラッグ動かす") && !hints.includes("ダブルクリック打ち直す"));
type MarksExpected = { zoom: number; shapes: Shape[][]; peeks: Record<string, Mark[]> };
const marksModel = (plan: Plan): MarksExpected => {
  const planned = simulate(plan.history);
  const zoom = plan.zoom;
  const shapes = [[], ...planned.map((p) => (p.shapes ?? []) as Shape[])];
  const peeks: Record<string, Mark[]> = {};
  planned.forEach((p, i) => {
    if (!p.peek) return;
    if (p.peek.editing) peeks[`peek ${i + 1}`] = [];
    else if (p.peek.which !== undefined) peeks[`peek ${i + 1}`] = selectionOf(shapes[i + 1][p.peek.which], zoom);
  });
  return { zoom, shapes, peeks };
};
function checkMarks(trace: ReadonlyArray<Observation>, expected: MarksExpected): Verdict {
  const seen = looks(trace);
  for (let k = 0; k < seen.length; k++) {
    const { marks, hints } = seen[k];
    // 何も選んでいない。つまみは、マウスの下のつかめる図形1つのものだけ。
    const allowed = overHandles(hints) ? (expected.shapes[k] ?? []).filter((s) => s.kind !== "text").map((s) => knobsOf(s, expected.zoom)) : [[]];
    if (!allowed.some((want) => sameMarks(marks, want)))
      return violation(`step ${k}`, overHandles(hints) ? "マウスの下の図形のつまみと違う印が出ている" : "選んでもマウスの下でもないのに、印が出ている", "marks", { actual: { marks, hints }, expected: allowed.map(round) });
  }
  for (const [at, want] of Object.entries(expected.peeks)) {
    const got = (valueAt(trace, at) as { marks?: Mark[] } | undefined)?.marks;
    if (!got || !sameMarks(got, want)) return violation(at, want.length ? "選んでいる図形の印と違う" : "打っている途中に、印が出ている", "marks", { actual: got, expected: round(want) });
  }
  const copy = valueAt(trace, "copy") as { marks: Mark[] | null } | undefined;
  if (copy?.marks?.length) return violation("copy", "コピーした画像に印が入っている", "marks", { actual: copy.marks, expected: [] });
  return pass;
}
const XY_TEXT = TEXTS.indexOf("x y");
oracleProperty({
  id: "marks",
  resolve,
  driver: settledDriver,
  timeout: 300_000,
  model: marksModel,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びの、どの時点でも、キャンバスに出る印は次のものだけで、コピーした画像には印が1つも入らない。選んでいる図形には選んだ印が出る。矢印と囲いはすべての端・角につまみの丸、テキストは文字の行の箱をつまみの半径だけ広げた点線の四角。何も選んでいないときは、マウスの下にあるつかめる矢印・囲いのすべての端・角のつまみだけが出る（帯が「ドラッグ 動かす / 端を動かす / 大きさを変える」と言っているとき）。打っている途中と打ち直している途中は、何も出ない。つまみの丸の半径は、表示の倍率によらず画面で同じ。",
    authority:
      "editor.test.tsx「選んだ図形は、選んだ印なしでコピーされる」、shapes.ts の drawHandles と drawFrame の説明（矢印と囲いはつまみ、テキストは文字のまわりの点線）、create-editor.ts redraw の説明（選んでいる図形と、マウスの下かつかんでいる図形のつまみ。打ち直しているテキストは描かない）; マウスの下かどうかを帯の案内で決めるのと、半径を画面の 4.5px にしたのは、委ねられた判断",
    limits:
      "ドラッグの途中（つかんでいる図形のつまみ）と、図形を選んでいる間にほかの図形へマウスを載せたときの印は見ない。マウスの下の図形がどれかは決めず、並びにある矢印・囲いのどれか1つのつまみの組であればよいとする（どれがマウスの下かは、マウスの下のものの法則とつかめる図形のテストが受け持つ）。テキストの点線の幅は、テストの canvas の測り方（1文字が文字の大きさの半分）で決まる。",
  },
  histories: generated(["select a shape", "select a text", "add text", "retype", "modifier key on a selection", "delete", "mouse over a shape while typing"], [
    { name: "the mouse over a corner while typing", enters: ["mouse over a shape while typing"], prefix: [RECT, S("typeOver", 0, 0, 0, AB)] },
    { name: "a selected rectangle", enters: ["select a shape"], prefix: [RECT, S("select")] },
    { name: "a selected arrow", enters: ["select a shape"], prefix: [S("draw", 0, 0, 3, 7), S("select")] },
    { name: "a selected text", enters: ["select a text"], prefix: [S("textAdd", 0, AB), S("select")] },
    { name: "typing", enters: ["add text"], prefix: [S("textAdd", 0, AB)] },
    { name: "retyping", enters: ["retype"], prefix: [S("textAdd", 0, AB), S("retype", 0, 0, XY_TEXT)] },
    { name: "a modifier key on a selected rectangle", enters: ["modifier key on a selection"], prefix: [RECT, S("modKey", 0, 0, 0, 1)] },
    { name: "one of two deleted", enters: ["delete"], prefix: [RECT, RECT, S("delete")] },
  ], [
    { name: "a selected rectangle at half size", history: { zoom: 0.5, steps: [RECT, S("select")] } },
    { name: "a selected text at half size", history: { zoom: 0.5, steps: [S("textAdd", 0, AB), S("select")] } },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => checkMarks(trace, expected),
  calibrations: [
    {
      name: "選んだ囲いに、つまみが出ていない",
      law: "marks",
      history: { constructed: "a selected rectangle" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 2" ? { ...o, value: { ...(o.value as object), marks: [] } } : o)),
    },
    {
      name: "選んだテキストに、点線ではなくつまみが出ている",
      law: "marks",
      history: { constructed: "a selected text" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 2" ? { ...o, value: { ...(o.value as object), marks: [{ kind: "knob", x: 0, y: 0, r: 4.5 }] } } : o)),
    },
    {
      name: "倍率を半分にしても、つまみの丸が画像の 4.5px のまま",
      law: "marks",
      history: { fixed: "a selected rectangle at half size" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 2" ? { ...o, value: { ...(o.value as { marks: Mark[] }), marks: (o.value as { marks: Mark[] }).marks.map((m) => ({ ...m, r: 4.5 })) } } : o)),
    },
    {
      name: "何もつかめないのに、消した囲いのつまみが残る",
      law: "marks",
      history: { constructed: "one of two deleted" },
      corrupt: (trace) => corruptStep(trace, 3, (l) => ({ ...l, marks: [...l.marks, { kind: "knob", x: 1, y: 1, r: 4.5 }] })),
    },
    {
      name: "打ち直している文字に、点線の四角が出ている",
      law: "marks",
      history: { constructed: "retyping" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 2" ? { ...o, value: { ...(o.value as object), marks: [{ kind: "frame", x: 0, y: 0, w: 10, h: 10 }] } } : o)),
    },
    {
      name: "コピーした画像に、つまみが入っている",
      law: "marks",
      history: { constructed: "a selected rectangle" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "copy" ? { ...o, value: { ...(o.value as object), marks: [{ kind: "knob", x: 1, y: 1, r: 4.5 }] } } : o)),
    },
  ],
});

// マウスの下の法則のモデル: 並びのあとの注釈と道具と、マウスを置く場所の一覧。
const hoverModel = (plan: Plan): { spots: Spot[]; tool: string; zoom: number } => ({
  spots: spotsOf(plan),
  tool: simulate(plan.history).at(-1)?.picked?.tool ?? FIRST_PICKED.tool,
  zoom: plan.zoom,
});
const SPOT_HINTS: Record<Spot["on"], string[]> = {
  end: ["ドラッグ端を動かす"],
  corner: ["ドラッグ大きさを変える"],
  line: ["ドラッグ動かす"],
  text: ["ドラッグ動かす", "ダブルクリック打ち直す"],
  nothing: [],
};
function checkHover(trace: ReadonlyArray<Observation>, expected: ReturnType<typeof hoverModel>): Verdict {
  const { spots, tool, zoom } = expected;
  for (const [j, spot] of [...spots, LEFT].entries()) {
    const at = `spot ${j + 1}`;
    const seen = valueAt(trace, at) as (Pointing & { marks: Mark[] }) | undefined;
    if (!seen) return violation(at, "マウスを置いた観測がない", "hover");
    const hints = GRAB_HINTS.filter((h) => seen.hints.includes(h));
    const picked = seen.hints.includes("選ぶのをやめる");
    // 選んでいる間は、「動かす」の案内を出さない（editor.test.tsx:25）。
    const want = SPOT_HINTS[spot.on].filter((h) => !picked || h !== "ドラッグ動かす");
    if (hints.join() !== want.join()) return violation(at, `${spot.name}にマウスがあるのに、案内が「${hints.join("・")}」（「${want.join("・")}」であるべき）`, "hover");
    const cursors =
      spot.on === "nothing" ? [tool === "text" ? "text" : "crosshair"]
      : spot.on === "end" ? ["grab"]
      : spot.on === "corner" ? cornerCursors([spot.shape!], spot.at)
      : ["move"];
    if (!cursors.includes(seen.cursor)) return violation(at, `${spot.name}にマウスがあるのに、カーソルが ${seen.cursor}（${cursors.join(" か ")} であるべき）`, "hover");
    // 選んでいる間のつまみは、選んだ図形のもの（法則 marks）。
    if (!picked && !sameMarks(seen.marks, spot.shape ? knobsOf(spot.shape, zoom) : [])) return violation(at, `${spot.name}にマウスがあるのに、つまみが ${JSON.stringify(seen.marks)}`, "hover");
  }
  return pass;
}
const respot = (j: number, change: Partial<Pointing & { marks: Mark[] }>) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === `spot ${j}` ? { ...o, value: { ...(o.value as Pointing), ...change } } : o));
const rehint = (j: number, hint: string) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => {
    if (o.checkpoint !== `spot ${j}`) return o;
    const v = o.value as Pointing;
    return { ...o, value: { ...v, hints: v.hints.split(hint).join("") } };
  });

oracleProperty({
  id: "hover",
  resolve,
  driver: hoverDriver,
  timeout: 300_000,
  model: hoverModel,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、マウスを置いた所にあるものが、必ず案内・カーソル・つまみに出る。矢印の端と囲いの角（画面で 5px ずれていても）では、形を変える案内とカーソル。矢印の軸と囲いの枠の上（画面で 5px ずれていても）とテキストの上では、動かす案内とカーソルで、テキストには打ち直す案内も出る。つまみは、そのとき下にある矢印か囲いにだけ出る。囲いの中・何もない所・画像の外では、どれも出ず、カーソルは道具の形になる。",
    authority:
      "editor.test.tsx「つかめる図形の上にマウスを置くと、動かせることを案内とカーソルで示す。外れると消える」（囲いの中はつかめない、テキストの道具でも動かすカーソルになる、も含む）「囲いの角をつかむと…カーソルは角の向きに合わせる」; shapes.ts の hits の説明「囲いは枠の線だけをつかめる」; create-editor.ts の hoverOn の説明「つまみは、マウスの下の図形にだけ出す」; 画面で 5px ずれてもつかめるとするのは、委ねられた判断",
    limits:
      "どこまで離れたらつかめなくなるか（5px より先と、囲いの線の近くの内側）は問わない。モデルの図形は重ならないので、重なったときにどれが手前かは問わない。図形を選んでいる間は「動かす」の案内を求めず、つまみも問わない。マウスを動かさずに図形のほうが変わったときは、法則 pointer と resting が受け持つ。並びがすべて終わったあとにだけ、マウスを置いて回る。",
  },
  histories: generated(["draw", "add text", "reshape", "undo"], [
    { name: "a rectangle and an arrow", enters: ["draw"], prefix: [RECT, S("draw", 0, 0, 3, 7)] },
    { name: "a text", enters: ["add text"], prefix: [S("textAdd", 0, AB)] },
    { name: "an undone rectangle", enters: ["undo"], prefix: [RECT, RECT, S("undo")] },
    { name: "a reshaped corner", enters: ["reshape"], prefix: [RECT, S("reshape", 0, 1)] },
  ], [
    { name: "only a rectangle", history: { zoom: 1, steps: [RECT] } },
    { name: "only an arrow", history: { zoom: 1, steps: [S("draw", 0, 0, 3, 7)] } },
    { name: "only a text", history: { zoom: 1, steps: [S("textAdd", 0, AB)] } },
    { name: "one of each at half zoom", history: { zoom: 0.5, steps: [RECT, S("draw", 0, 0, 3, 7), S("textAdd", 0, AB)] } },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => checkHover(trace, expected),
  calibrations: [
    { name: "囲いの角にマウスがあるのに、案内が出ない", law: "hover", history: { fixed: "only a rectangle" }, corrupt: rehint(1, "ドラッグ大きさを変える") },
    { name: "矢印の端にマウスがあるのに、カーソルが十字のまま", law: "hover", history: { fixed: "only an arrow" }, corrupt: respot(1, { cursor: "crosshair" }) },
    { name: "テキストにマウスがあるのに、打ち直す案内が出ない", law: "hover", history: { fixed: "only a text" }, corrupt: rehint(1, "ダブルクリック打ち直す") },
    { name: "囲いの角にマウスがあるのに、つまみが出ない", law: "hover", history: { fixed: "only a rectangle" }, corrupt: respot(1, { marks: [] }) },
    {
      name: "画像の外へ出ても、カーソルが動かす形のまま", law: "hover", history: { fixed: "only a rectangle" },
      corrupt: (trace) => {
        const last = trace.filter((o) => o.checkpoint.startsWith("spot ")).length;
        return respot(last, { cursor: "move" })(trace);
      },
    },
  ],
});

// マウスを置いたままの法則のモデル: マウスが、最後に画像の上で使った場所にあるままの操作の番号。
// 帯のボタンを押す操作は入れない（本物のマウスは、ボタンの上へ動いている）。並びのあとの、送っているあいだと失敗したあとも見る。
const restingModel = (plan: Plan): string[] => [...plan.steps.flatMap((commands, i) => (commands.some((c) => c.t === "click") ? [] : [`${i + 1}`])), "sending", "failed"];
const grabHints = (hints: string) => GRAB_HINTS.filter((h) => hints.includes(h)).join("・");
function checkResting(trace: ReadonlyArray<Observation>, resting: string[]): Verdict {
  const read = (k: string) => valueAt(trace, `pointer ${k}`) as { shown: Pointing; fresh: Pointing } | undefined;
  for (const k of resting) {
    // まだ一度もマウスを画像の上で使っていなければ、読みがない。
    const now = read(k);
    if (!now) continue;
    const [got, want] = [grabHints(now.shown.hints), grabHints(now.fresh.hints)];
    if (got !== want) return violation(`pointer ${k}`, `マウスを動かさずに図形が変わったあと、案内が「${got}」（マウスの下にあるのは「${want}」）`, "resting");
    if (now.shown.cursor !== now.fresh.cursor) return violation(`pointer ${k}`, `マウスを動かさずに図形が変わったあと、カーソルが ${now.shown.cursor}（${now.fresh.cursor} であるべき）`, "resting");
  }
  return pass;
}
const reshown = (k: number | string, change: Partial<Pointing>) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => {
    if (o.checkpoint !== `pointer ${k}`) return o;
    const v = o.value as { shown: Pointing; fresh: Pointing };
    return { ...o, value: { ...v, shown: { ...v.shown, ...change } } };
  });
// 囲いを2つ描いてから、1つ目の線の上にマウスを置く（2px の動きなので、図形は変わらない）。
const ON_FIRST = [RECT, RECT, S("nudge")];

oracleProperty({
  id: "resting",
  resolve,
  driver: restingDriver,
  timeout: 300_000,
  model: restingModel,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "マウスを動かさずに、描き終える・取り消す・やり直すなどで図形が変わったら、案内とカーソルは、いまマウスの下にあるものに合う。まだ下にある図形と、下に来た図形の案内が出て、もうなければ消える。コピーを送り始めたときと、失敗したときも同じ。返事を待つあいだは何もつかめないので、案内とカーソルは出ない。",
    authority:
      "Decision by togana (GitHub togana), 2026-12-25: マウスの下に図形が来たら、動かさなくても案内とカーソルを出す; editor.test.tsx「図形の上にマウスを置いたまま次の画像が届いたり、閉じたりしたら、案内とカーソルを戻す」; まだ下にある図形の案内が残ることまで求めるのは、委ねられた判断; Decision by togana (GitHub togana), 2026-12-25: コピーを送り始めたら案内とカーソルを消し、失敗してまたつかめるようになったら、動かさなくても戻す; editor.test.tsx「送っている最中は、図形をつかめず、動かせるという案内も出さない」",
    limits:
      "帯のボタンを押したときは問わない（本物のマウスは、ボタンの上へ動いている）。マウスを動かし直したときの読みを正しいものとする（その正しさは、法則 hover が受け持つ）。",
  },
  histories: generated(["undo", "redo", "next image", "draw", "add text", "add blank text", "esc while retyping", "slipped onto a shape", "mouse over a shape while typing"], [
    { name: "a drawn rectangle under the mouse", enters: ["draw"], prefix: [RECT] },
    { name: "a redo under the mouse", enters: ["redo"], prefix: [RECT, S("undo"), S("redo")] },
    { name: "a typed text under the mouse", enters: ["add text"], prefix: [S("textAdd", 0, AB)] },
    { name: "a blank text beside a rectangle", enters: ["add blank text"], prefix: [RECT, S("textAdd", 0, BLANK)] },
    { name: "a given up retype under the mouse", enters: ["esc while retyping"], prefix: [S("textAdd", 0, AB), S("escRetype", 0, 0, XY)] },
    { name: "slipped onto a rectangle", enters: ["slipped onto a shape"], prefix: [RECT, S("beside", 0, 1)] },
    { name: "the mouse over a corner while typing", enters: ["mouse over a shape while typing"], prefix: [RECT, S("typeOver", 0, 0, 0, AB)] },
    { name: "an undo beside the mouse", enters: ["undo"], prefix: [...ON_FIRST, S("undo")] },
    { name: "a redo beside the mouse", enters: ["undo", "redo"], prefix: [...ON_FIRST, S("undo"), S("redo")] },
    { name: "an undo under the mouse", enters: ["undo"], prefix: [RECT, S("undo")] },
    { name: "a next image under the mouse", enters: ["next image"], prefix: [RECT, S("next")] },
  ], [
    { name: "a copy with the mouse on a rectangle", history: { zoom: 1, steps: [RECT] } },
    // 線の太い、端の囲い。離した所は画像の外だが、線からはちょうど 6px。
    { name: "a thick edge rectangle, let go outside the image", history: { zoom: 0.5, steps: [S("draw", 0, 2), S("resize", 0, 0, 2), S("edgePull")] } },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => checkResting(trace, expected),
  calibrations: [
    { name: "ほかの図形を取り消したら、マウスの下の囲いの案内まで消えた", law: "resting", history: { constructed: "an undo beside the mouse" }, corrupt: reshown(4, { hints: "↵コピーして閉じる⌘Z取り消すesc閉じる" }) },
    { name: "描き終えた囲いの角がマウスの下にあるのに、案内が出ない", law: "resting", history: { constructed: "a drawn rectangle under the mouse" }, corrupt: reshown(1, { hints: "↵コピーして閉じる⌘Z取り消すesc閉じる" }) },
    { name: "ほかの図形をやり直したら、カーソルが十字に戻った", law: "resting", history: { constructed: "a redo beside the mouse" }, corrupt: reshown(5, { cursor: "crosshair" }) },
    { name: "マウスの下の囲いを取り消したのに、角のカーソルが残る", law: "resting", history: { constructed: "an undo under the mouse" }, corrupt: reshown(2, { cursor: "nwse-resize" }) },
    { name: "コピーに失敗してまたつかめるのに、カーソルが十字のまま", law: "resting", history: { fixed: "a copy with the mouse on a rectangle" }, corrupt: reshown("failed", { cursor: "crosshair" }) },
    { name: "送っているあいだはつかめないのに、角のカーソルが残る", law: "resting", history: { fixed: "a copy with the mouse on a rectangle" }, corrupt: reshown("sending", { cursor: "nwse-resize" }) },
    { name: "画像の外で離したのに、囲いの上にいるときのカーソルが残る", law: "resting", history: { fixed: "a thick edge rectangle, let go outside the image" }, corrupt: reshown(3, { cursor: "move" }) },
  ],
});

// 打っている途中の入力欄は、確定したときの文字と同じ場所・大きさ・色に出る。
// 打っている途中のキャンバスは、打つ前の注釈のうち、打ち直している文字を除いたもの（その文字は入力欄にだけ出る）。
const boxesOf = (plan: Plan) => {
  const planned = simulate(plan.history);
  const before = viewsOf(planned, plan.zoom);
  const typing = planned.flatMap((s, i) => (s.peek?.box ? [{ at: `peek ${i + 1}`, box: s.peek.box, view: before[i].filter((_, j) => j !== s.peek!.which) }] : []));
  return { boxes: Object.fromEntries(typing.map((t) => [t.at, t.box])), views: Object.fromEntries(typing.map((t) => [t.at, t.view])) };
};
oracleProperty({
  id: "typing box",
  resolve,
  driver,
  timeout: 300_000,
  model: boxesOf,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな操作の並びの中で文字を打っている途中でも（新しく打つ・打ち直す・途中で帯の色や太さ、⌘+ / ⌘− を使う）、入力欄は、確定したときに置かれる文字と同じ場所（左端と1行目の上端）・同じ画面での大きさ・同じ色に出ている。そのあいだキャンバスには打つ前の注釈が出ていて、打ち直している文字だけは描かれない（入力欄と二重に見えない）。",
    authority:
      "editor.test.tsx「打ち直している途中で色や大きさを替えると、そのテキストの色と大きさが変わる」（入力欄の色と大きさ）、「縮めて出している画像でも、置いたときの大きさのまま打ち直せる」（画面では 24px に見える）、「打っている途中に押すと、打っている文字が1段ずつ大きく・小さくなる」; 確定したときの文字は、操作の結果の法則と同じモデル; create-editor.ts redraw の説明「打ち直しているテキストは、入力欄に出ているので描かない」",
    limits: "入力欄の幅と高さ、縁取り（text-shadow）、点線の枠、複数行は見ない。",
  },
  histories: generated(["add text", "retype", "color while typing", "size while retyping", "text step while typing"], [
    { name: "typing", enters: ["add text"], prefix: [S("textAdd", 0, AB)] },
    { name: "retyping", enters: ["retype"], prefix: [S("textAdd", 0, AB), S("retype", 0, 0, XY)] },
    { name: "retyping the second text", enters: ["retype"], prefix: [S("textAdd", 0, AB), S("textAdd", 1, AB), S("retype", 1, 0, XY)] },
    { name: "a color while typing", enters: ["color while typing"], prefix: [S("typeStyle", 0, 0, 4, AB)] },
    { name: "a size while retyping", enters: ["size while retyping"], prefix: [S("textAdd", 0, AB), S("typeStyle", 0, 3, 2, XY)] },
    { name: "a step while typing", enters: ["text step while typing"], prefix: [S("typeStyle", 0, 4, 0, AB)] },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => {
    const palette = valueAt(trace, "palette") as string[];
    for (const [at, want] of Object.entries(expected.views)) {
      const view = ((valueAt(trace, at) as { view?: Record<string, unknown>[] } | undefined)?.view ?? []);
      if (view.length !== want.length) return violation(at, `打っている途中のキャンバスの図形が ${view.length} 個（${want.length} 個であるべき）`, "typing box");
      for (let i = 0; i < want.length; i++) {
        const wrong = sameShape(view[i], want[i], palette);
        if (wrong) return violation(at, `打っている途中のキャンバスの ${i + 1} 番目の図形の${wrong}`, "typing box");
      }
    }
    for (const [at, want] of Object.entries(expected.boxes)) {
      const got = (valueAt(trace, at) as { input?: Input } | undefined)?.input;
      if (!got) return violation(at, "打っている途中なのに、入力欄が出ていない", "typing box");
      if (!near(got.x, want.x) || !near(got.top, want.top)) return violation(at, `入力欄の場所が ${JSON.stringify([got.x, got.top])}（${JSON.stringify([want.x, want.top])} であるべき）`, "typing box");
      if (!near(got.px, want.px)) return violation(at, `入力欄の文字の大きさが ${got.px}px（${want.px}px であるべき）`, "typing box");
      if (got.color !== palette[want.color]) return violation(at, `入力欄の文字の色が ${got.color}（${palette[want.color]} であるべき）`, "typing box");
    }
    return pass;
  },
  calibrations: [
    {
      name: "打ち直しで大きさを替えても、入力欄の文字が前の大きさのまま",
      law: "typing box",
      history: { constructed: "a size while retyping" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 2" ? { ...o, value: { ...(o.value as object), input: { ...((o.value as { input: object }).input), px: 24 } } } : o)),
    },
    {
      name: "2つ目のテキストを打ち直している間も、キャンバスにその文字が残る",
      law: "typing box",
      history: { constructed: "retyping the second text" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 3" ? { ...o, value: { ...(o.value as object), view: (valueAt(trace, "step 2") as Look).view } } : o)),
    },
    {
      name: "入力欄が、押した場所から 1px ずれて出る",
      law: "typing box",
      history: { constructed: "typing" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "peek 1" ? { ...o, value: { ...(o.value as object), input: { ...((o.value as { input: { x: number } }).input), x: (o.value as { input: { x: number } }).input.x + 1 } } } : o)),
    },
  ],
});

// ドラッグの途中で描き直されたあとの見た目は、そこで離したときの見た目と同じ（離す前の最後の動きと、離す場所が同じ操作だけ）。
oracleProperty({
  id: "dragging",
  resolve,
  driver,
  timeout: 300_000,
  model: (plan: Plan) => simulate(plan.history).flatMap((s, i) => (s.commands.some((c) => c.t === "frame") ? [i + 1] : [])),
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びの中でも、矢印や囲いを引いている途中・図形を動かしている途中・つまみで形を変えている途中に、描き直されたあとの画面の注釈は、その場所で離したときにできる注釈と同じ。1 フレームのあいだに何度マウスが動いても、描き直すのは 1 回だけ。",
    authority:
      "docs/usage.md の操作表（根元から先へドラッグ、角から角へドラッグ、ドラッグで動かす、丸をドラッグして形を直す）: ドラッグの途中の見た目が、離したときの結果を先に見せていること; どこで同じとみなすかは委ねられた判断; Decision by togana (GitHub togana), 2026-12-25: 描き直しが 1 フレームに 1 回だけであることも約束にする",
    limits:
      "描き直しは次のフレームまで待つ（その前の見た目は問わない）。つまみの丸、選んだ印、マウスの下の印は見ない。途中で元の場所へ戻す並びは、戻した場所で離すので、離す前の最後の動きの場所が同じものとして見る。",
  },
  histories: generated(["draw", "move", "reshape", "nudge by 3px", "tiny drag"], [
    { name: "drawing", enters: ["draw"], prefix: [RECT] },
    { name: "moving", enters: ["move"], prefix: [RECT, S("move", 0, 0, 3, 5)] },
    { name: "reshaping", enters: ["reshape"], prefix: [RECT, S("reshape", 0, 1, 3, 5)] },
    { name: "pulling the tail of an arrow", enters: ["reshape"], prefix: [ARROW, S("reshape", 0, 0, 3, 5)] },
    { name: "an arrow too small to place", enters: ["tiny drag"], prefix: [S("tiny", 0, 1)] },
    { name: "a box too small to place", enters: ["tiny drag"], prefix: [RECT, S("tiny", 0, 3)] },
    { name: "moving by 3px", enters: ["nudge by 3px"], prefix: [RECT, S("nudge", 0, 1)] },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => {
    const seen = looks(trace);
    for (const k of expected) {
      const verdict = differs(`drag ${k}`, "dragging", valueAt(trace, `drag ${k}`), seen[k]?.view, "ドラッグの途中の見た目が、そこで離したときの見た目と違う");
      if (verdict) return verdict;
      const redraws = valueAt(trace, `redraws ${k}`) as number;
      if (!(redraws <= 1)) return violation(`redraws ${k}`, `1 フレームのあいだに ${redraws} 回描き直した`, "dragging");
    }
    return pass;
  },
  calibrations: [
    {
      name: "動かしている途中の囲いが、元の場所に描かれたまま",
      law: "dragging",
      history: { constructed: "moving" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "drag 2" ? { ...o, value: viewOf(trace, 1) } : o)),
    },
    {
      name: "マウスが動くたびに描き直す",
      law: "dragging",
      history: { constructed: "drawing" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "redraws 1" ? { ...o, value: 2 } : o)),
    },
    {
      name: "引いている途中の囲いが、描かれない",
      law: "dragging",
      history: { constructed: "drawing" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "drag 1" ? { ...o, value: [] } : o)),
    },
  ],
});

// コピーの失敗の並び: 閉じ方はいつも failed copy。
const failingArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(...ZOOMS),
  steps: fc.array(stepArb, { minLength: 1, maxLength: MAX_STEPS }),
  end: fc.constant("failed copy" as const),
});
oracleProperty({
  id: "failed copy",
  resolve,
  driver: endingDriver,
  timeout: 300_000,
  model: () => null,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びのあとでも、↵ のコピーを Go が受け取れなかったら、その理由を帯に出し、閉じずに、注釈もそのまま残す。そのあともう一度 ↵ を押すと、ふつうにコピーして、いまの画像を1回だけ閉じる。",
    authority: "editor.test.tsx「コピーできなかったら、理由を出して開いたままにする。理由は 4 秒で消え、もう一度コピーできる」",
    limits: "理由が 4 秒で消えること、理由が出ている間にもう一度失敗した場合、送っている最中の操作は見ない。",
  },
  histories: generated(["draw", "add text"], [
    { name: "a rectangle", enters: ["draw"], prefix: [RECT], end: "failed copy" },
    { name: "a text", enters: ["add text"], prefix: [S("textAdd", 0, AB)], end: "failed copy" },
  ], [], failingArb),
  reached: reachedOf,
  check: (_, trace) => {
    const failed = valueAt(trace, "failed") as (Sent & { hints: string; view: unknown; shown: unknown }) | undefined;
    if (!failed) return violation("failed", "失敗のあとの様子が読めない", "failed copy");
    const atFailure = differs("failed", "failed copy", { closed: failed.closed, sent: failed.sent, hints: failed.hints, view: failed.view }, { closed: [], sent: [COPY_POST], hints: FAILURE, view: failed.shown }, "失敗したら、理由を出して、閉じずに注釈を残すべき");
    if (atFailure) return atFailure;
    const end = valueAt(trace, "end") as (Sent & { latest: number }) | undefined;
    if (!end) return violation("end", "もう一度の ↵ で閉じなかった", "failed copy");
    return differs("end", "failed copy", { closed: end.closed, sent: end.sent }, { closed: [end.latest], sent: [COPY_POST, COPY_POST] }, "もう一度の ↵ で、コピーしてから1回だけ閉じるべき") ?? pass;
  },
  calibrations: [
    {
      name: "コピーに失敗したら、閉じてしまう",
      law: "failed copy",
      history: { constructed: "a rectangle" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "failed" ? { ...o, value: { ...(o.value as object), closed: [0] } } : o)),
    },
    {
      name: "コピーに失敗したら、注釈が消える",
      law: "failed copy",
      history: { constructed: "a text" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "failed" ? { ...o, value: { ...(o.value as object), view: [] } } : o)),
    },
  ],
});

// Go に「描き終えた」と知らせる。
type Ready = { latestOnce: boolean; onlySent: boolean; inOrder: boolean };
oracleProperty({
  id: "ready",
  ...COMMON,
  model: () => ({ latestOnce: true, onlySent: true, inOrder: true }),
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びでも、Go から届いた画像のうち最後に届いたものについては、その番号で EditorReady（描き終えた知らせ）をちょうど1回呼ぶ。呼ぶのは届いた画像の番号だけで、届いた順に、同じ番号では二度呼ばない（読み込みを待つあいだに次の画像が届いたら、古い番号では呼ばなくてよい）。",
    authority:
      "editor.test.tsx「開くと Go に出すべき画像を聞き、画像を出してから、その番号で EditorReady を呼ぶ」「画像の読み込みを待ってから EditorReady を呼ぶ。待つあいだに次の画像が来たら、古い番号では呼ばない」",
    limits: "画像を出してから呼ぶこと（呼んだ時点の画面）と、読み込めない・終わらない場合は見ない。次の画像は、いまの画像と同じ大きさ。",
  },
  histories: generated(["next image", "next image while typing"], [
    { name: "the next image", enters: ["next image"], prefix: [RECT, S("next")] },
    { name: "two images in a row", enters: ["next image"], prefix: [S("next"), S("next")] },
    { name: "the next image while typing", enters: ["next image while typing"], prefix: [S("next", 0, 1, 0, AB)] },
  ]),
  reached: reachedOf,
  check: (_, trace, expected) => differs("ready", "ready", valueAt(trace, "ready"), expected, "EditorReady の呼び方が違う") ?? pass,
  calibrations: [
    {
      name: "最後に届いた画像で、EditorReady を呼ばない",
      law: "ready",
      history: { constructed: "the next image" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "ready" ? { ...o, value: { ...(o.value as Ready), latestOnce: false } } : o)),
    },
  ],
});

// 閉じたあとと、次に開いたとき。
type AfterClose = { prevented: boolean[]; closed: number[]; sent: string[]; canUndo: boolean };
oracleProperty({
  id: "after closing",
  resolve,
  driver: endingDriver,
  timeout: 300_000,
  model: () => null,
  owns: ["src/features/editor/create-editor.ts#createEditor", "src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "どんな操作の並びと閉じ方のあとでも、閉じたあとは、キー（↵・⌘C・⌫・esc）もメニューのコピーも Go からの「閉じる」もドラッグも効かず、Go に何も送らず、閉じ直しもしない。そのあと次の画像が届くと、前の注釈・取り消し・やり直し・打ちかけ・コピーの失敗の理由は残っておらず、帯は何もしていないときの案内になる。その画像を ↵ でコピーすると、注釈のない画像を送って、その画像を1回だけ閉じる。",
    authority:
      "editor.test.tsx「閉じたあとは、キーも Go からの「閉じる」も効かない。EditorClose は 1 回だけ」「コピーの失敗の理由が出ていても、閉じると消える」「閉じてから次の画像を開くと、前の注釈は残っていない」",
    limits: "閉じている最中（送っている最中）の操作と、閉じたあとの道具・色・太さは見ない。次の画像は、前と同じ大きさ。",
  },
  histories: generated(
    ENDS.map((e) => `closed by ${e}`),
    ENDS.map((end) => ({ name: `ends: ${end}`, enters: [`closed by ${end}`], prefix: [RECT, S("textAdd", 0, AB)], end })),
    [{ name: "the next image while typing, then esc", history: { zoom: 1, steps: [S("draw"), S("next", 0, 1, 0, AB)], end: "esc" } }],
    endedArb,
  ),
  reached: reachedOf,
  check: (_, trace) => {
    const end = valueAt(trace, "end") as (Sent & { latest: number }) | undefined;
    const after = valueAt(trace, "after close") as AfterClose | undefined;
    if (!end || !after) return violation("after close", "閉じたあとの様子が読めない", "after closing");
    const quiet = differs("after close", "after closing", after, { prevented: [false, false, false, false], closed: end.closed, sent: end.sent, canUndo: false }, "閉じたあとのキーや Go からの「閉じる」が効いた");
    if (quiet) return quiet;
    const reopened = differs("reopened", "after closing", valueAt(trace, "reopened"), { view: [], canUndo: false, canRedo: false, hints: "↵コピーして閉じるesc閉じる", typing: false }, "次に開いた画像に、前のものが残っている");
    if (reopened) return reopened;
    return differs("reclosed", "after closing", valueAt(trace, "reclosed"), { closed: [...end.closed, end.latest + 1], sent: [...end.sent, COPY_POST], copied: [] }, "次の画像を ↵ でコピーして、1回だけ閉じるべき") ?? pass;
  },
  calibrations: [
    {
      name: "閉じたあとの ↵ で、もう一度コピーを送る",
      law: "after closing",
      history: { constructed: "ends: esc" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "after close" ? { ...o, value: { ...(o.value as AfterClose), sent: [...(o.value as AfterClose).sent, COPY_POST] } } : o)),
    },
    {
      name: "次に開いた画像に、前の注釈が残っている",
      law: "after closing",
      history: { constructed: "ends: enter" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "reopened" ? { ...o, value: { ...(o.value as object), view: viewOf(trace, 1) } } : o)),
    },
  ],
});

// 効く組み合わせのほかの修飾キー。並びの半分ほどを、その操作にする（どのキーも、どの組み合わせも押されるように）。
const modArb: fc.Arbitrary<History> = fc.record({
  zoom: fc.constantFrom(...ZOOMS),
  steps: fc.array(
    fc.oneof(
      stepArb,
      fc.record({
        op: fc.constant("modKey" as const),
        p: fc.integer({ min: 0, max: PARAM }),
        q: fc.integer({ min: 0, max: PARAM }),
        r: fc.integer({ min: 0, max: PARAM }),
        s: fc.integer({ min: 0, max: PARAM }),
      }),
    ),
    { minLength: 1, maxLength: MAX_STEPS },
  ),
  end: fc.constantFrom(...ENDS),
});
const MOD_KEY = (q: number, r = 0, s = 0) => S("modKey", 0, q, r, s);
const freeSteps = (plan: Plan) => {
  const planned = simulate(plan.history);
  return {
    free: planned.flatMap((s, i) => (s.commands.some((c) => c.t === "key" && c.free) ? [i + 1] : [])),
    acts: planned.flatMap((s, i) => (s.commands.some((c) => c.t === "key" && c.acts) ? [i + 1] : [])),
  };
};
oracleProperty({
  id: "modifier keys",
  resolve,
  driver: endingDriver,
  timeout: 300_000,
  model: freeSteps,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "どんな操作の並びの中でも（図形を選んでいるときも）、帯のキー（A・R・T・1〜6）と ↵ を修飾キー（⇧・⌘・⌃・⌥）といっしょに押す、esc・⌫・Delete を ⌘・⌃・⌥ といっしょに押す、C・Z・= ・− を ⌘ なしか ⌃・⌥ といっしょに押すと、何も起きない。注釈・取り消し・やり直し・道具・色・太さ・選んでいる図形は変わらず、Go に何も送らず、閉じず、そのキーのふつうの働きも止めない。効くキー（esc、選んだ図形の色の 1〜6 と ⌫、⌘+ / ⌘−。⌘+ は US の ⌘=、JIS の ⌘; と ⌘⇧;、テンキーの ⌘+ でも、⌘− はテンキーの ⌘− でも）は、そのキーのふつうの働きを止める（WebView の拡大・縮小などにさせない）。",
    authority:
      "editor.test.tsx「修飾キーを押しているときと、色のない数字では替えない」「⌃Z や ⌥⌘Z、修飾キーつきの ⌫ では取り消さない」「押しっぱなしの ↵ と、⇧ などの修飾キーつきの ↵・C ではコピーしない」「選んだテキストに効き、取り消せる。JIS の ⌘; でも大きくなる」; create-editor.ts の「ほかに効くものがなくても、WebView の拡大・縮小にはさせない」; esc・Delete の組み合わせとテンキーの ⌘+ / ⌘− は委ねられた判断",
    limits: "⇧ だけといっしょの esc・⌫・Delete と、⌘⇧C・⌘⇧Z・⌘⇧= は、効くほうに入れる（この法則は見ない）。打っている途中のキーは見ない。",
  },
  histories: generated(["modifier key", "modifier key on a selection", "text step"], [
    { name: "⌘⌃Z after a rectangle", enters: ["modifier key"], prefix: [RECT, MOD_KEY(FREE_KEYS.findIndex(([k]) => k === "z"), 4)], end: "esc" },
    { name: "⌘2 on a selection", enters: ["modifier key on a selection"], prefix: [RECT, MOD_KEY(4, 1, 1)], end: "esc" },
    { name: "⌘; on a text", enters: ["text step"], prefix: [S("textAdd", 0, AB), S("textStep", 0, 1, 0, 1)], end: "esc" },
  ], [], modArb),
  reached: reachedOf,
  check: (_, trace, expected) => {
    const seen = looks(trace);
    for (const k of expected.acts) {
      const prevented = valueAt(trace, `acts ${k}`) as boolean[] | undefined;
      if (!prevented || !prevented.every(Boolean)) return violation(`acts ${k}`, `効くキーで、ふつうの働きを止めなかった（${JSON.stringify(prevented)}）`, "modifier keys");
    }
    for (const k of expected.free) {
      const prevented = valueAt(trace, `free ${k}`) as boolean[] | undefined;
      if (!prevented || prevented.some(Boolean)) return violation(`free ${k}`, `効かないはずのキーで、ふつうの働きを止めた（${JSON.stringify(prevented)}）`, "modifier keys");
      const before = seen[k - 1];
      const now = seen[k];
      const verdict = differs(`step ${k}`, "modifier keys", now && { view: now.view, canUndo: now.canUndo, canRedo: now.canRedo, picked: now.picked }, before && { view: before.view, canUndo: before.canUndo, canRedo: before.canRedo, picked: before.picked }, "効かないはずのキーで、何かが変わった");
      if (verdict) return verdict;
      const sentNow = valueAt(trace, `sent ${k}`) as Sent | undefined;
      if (sentNow && (sentNow.closed.length || sentNow.sent.length)) return violation(`sent ${k}`, "効かないはずのキーで、送った・閉じた", "modifier keys");
    }
    return pass;
  },
  calibrations: [
    {
      name: "⌘⌃Z で取り消してしまう",
      law: "modifier keys",
      history: { constructed: "⌘⌃Z after a rectangle" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "step 2" ? { ...o, value: { ...(o.value as Look), view: [], canUndo: false, canRedo: true } } : o)),
    },
    {
      name: "⌘+ で、WebView を拡大させてしまう",
      law: "modifier keys",
      history: { constructed: "⌘; on a text" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "acts 2" ? { ...o, value: (o.value as boolean[]).map(() => false) } : o)),
    },
    {
      name: "⌘2 で、ふつうの働きを止めてしまう",
      law: "modifier keys",
      history: { constructed: "⌘2 on a selection" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "free 2" ? { ...o, value: [true] } : o)),
    },
  ],
});

// ── 画像を受け取れていない画面 ─────────────────────────────────

// 画像を受け取れていない画面への入力。esc（⇧ といっしょでも）と Go からの「閉じる」は、Go がいま出している画像を閉じてもらう。
// wait は、Go からの返事を待つ。最後に画像が届く（arrive）なら、待たずにすぐ届く（聞いている途中なら、聞いている間に届く）。
type BlindEvent = { e: (typeof BLIND_EVENTS)[number]; k: number };
type Blind = { goShows: boolean; events: BlindEvent[]; arrive: boolean };
const BLIND_EVENTS = ["esc", "shift esc", "go close", "key", "drag", "menu copy", "wait"] as const;
// esc のほかのキー。どれも効かず、ふつうの働きも止めない。
const BLIND_KEYS: [string, string, KeyboardEventInit][] = [
  ["Enter", "Enter", {}],
  ["Backspace", "Backspace", {}],
  ["c", "KeyC", { metaKey: true }],
  ["r", "KeyR", {}],
  ["2", "Digit2", {}],
  ["t", "KeyT", {}],
  ["z", "KeyZ", { metaKey: true }],
  ["=", "Equal", { metaKey: true }],
  ["Escape", "Escape", { metaKey: true }],
  ["Escape", "Escape", { ctrlKey: true }],
  ["Escape", "Escape", { altKey: true }],
];
const closes = (e: BlindEvent["e"]) => e === "esc" || e === "shift esc" || e === "go close";
// 返事を待ったあとの「閉じる」があったか（なければ、聞いている途中の「閉じる」が、届いた画像に追い越される）。
function blindFlow(h: Blind) {
  let pending = false;
  let settled = false;
  for (const ev of h.events) {
    if (closes(ev.e)) pending = true;
    else if (ev.e === "wait" && pending) [pending, settled] = [false, true];
  }
  return { settled: settled || (pending && !h.arrive), racing: pending && h.arrive };
}
const blindModel = (h: Blind) => {
  const { settled } = blindFlow(h);
  return {
    blind: {
      prevented: h.events.flatMap((ev) => (ev.e === "esc" || ev.e === "shift esc" ? [true] : ev.e === "key" || ev.e === "menu copy" ? [false] : [])),
      view: [],
      picked: { tool: "矢印", color: "赤", size: "中" },
      hints: "↵コピーして閉じるesc閉じる",
      canUndo: false,
      sent: [],
      ready: [],
    },
    end: { closed: h.goShows && settled ? ["shown"] : [], ready: h.arrive ? ["arrived"] : [], opened: h.arrive ? true : null, errors: [] },
  };
};
const blindReached = (h: Blind) =>
  new Set([
    ...(h.events.some((ev) => ev.e === "esc" || ev.e === "shift esc") ? ["esc with no image"] : []),
    ...(h.events.some((ev) => ev.e === "go close") ? ["Go closes with no image"] : []),
    ...(h.events.some((ev) => closes(ev.e)) && !h.goShows ? ["Go shows nothing"] : []),
    ...(h.events.some((ev) => closes(ev.e)) && h.goShows && blindFlow(h).settled ? ["closed the shown image"] : []),
    ...(blindFlow(h).racing ? ["an image arrives while asking"] : []),
    ...(h.events.filter((ev) => closes(ev.e)).length > 1 ? ["closed twice"] : []),
    ...(h.events.some((ev) => ev.e === "key" || ev.e === "drag" || ev.e === "menu copy") ? ["other input with no image"] : []),
  ]);
const BLIND_STATES = ["esc with no image", "Go closes with no image", "Go shows nothing", "closed the shown image", "an image arrives while asking", "closed twice", "other input with no image"];
const blindArb: fc.Arbitrary<Blind> = fc.record({
  goShows: fc.boolean(),
  events: fc.array(fc.record({ e: fc.constantFrom(...BLIND_EVENTS), k: fc.integer({ min: 0, max: PARAM }) }), { minLength: 1, maxLength: 8 }),
  arrive: fc.boolean(),
});
const B = (e: BlindEvent["e"], k = 0): BlindEvent => ({ e, k });

async function driveBlind(h: Blind, observe: Observe) {
  const errors: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(" ")));
  const onError = (event: ErrorEvent) => void errors.push(String(event.message));
  window.addEventListener("error", onError);
  // Go がいま出している画像と、あとから届く画像の番号（走らせるたびに新しい）。
  const shown = ++token;
  const arrived = ++token;
  const name = (t: unknown) => (t === shown ? "shown" : t === arrived ? "arrived" : "other");
  const closedFrom = backend.argsOf("EditorClose").length;
  const readyFrom = backend.argsOf("EditorReady").length;
  const sentFrom = backend.posts.length;
  let screen: EditorScreen | null = null;
  try {
    // 開くときは、Go は何も出していない（前に走らせた並びの返事を残さない）。
    backend.handlers.EditorShot = () => null;
    screen = await openEditor(backend, null);
    backend.handlers.EditorShot = () => (h.goShows ? { ...SHOT, id: `shot-${shown}`, url: `/plugin/screenshot/image/shot-${shown}`, token: shown } : null);
    const prevented: boolean[] = [];
    for (const ev of h.events) {
      if (ev.e === "esc" || ev.e === "shift esc") prevented.push(screen.key("Escape", { code: "Escape", shiftKey: ev.e === "shift esc" }).defaultPrevented);
      else if (ev.e === "go close") backend.emit("editor-close", undefined);
      else if (ev.e === "key") {
        const [k, code, init] = BLIND_KEYS[ev.k % BLIND_KEYS.length];
        prevented.push(screen.key(k, { code, ...init }).defaultPrevented);
      } else if (ev.e === "drag") {
        screen.press(10 + (ev.k % 50), 10);
        flush();
        screen.moveTo(200, 100);
        flush();
        screen.release(200, 100);
        flush();
      } else if (ev.e === "menu copy") {
        const copyEvent = new Event("copy", { bubbles: true, cancelable: true });
        document.dispatchEvent(copyEvent);
        prevented.push(copyEvent.defaultPrevented);
      } else await screen.idle();
    }
    flush();
    observe("blind", {
      prevented,
      view: round(screen.drawn()),
      picked: screen.picked(),
      hints: screen.hints(),
      canUndo: screen.canUndo(),
      sent: backend.posts.slice(sentFrom).map((p) => `${p.method} ${p.url}`),
      ready: backend.argsOf("EditorReady").slice(readyFrom).map(([t]) => name(t)),
    });
    const url = `/plugin/screenshot/image/shot-${arrived}`;
    if (h.arrive) {
      screen.shot({ ...SHOT, id: `shot-${arrived}`, url, token: arrived });
      await vi.waitFor(() => {
        if (!backend.argsOf("EditorReady").some(([t]) => t === arrived)) throw new Error("まだ開いていない");
      }, { timeout: 2000, interval: 2 }).catch(() => {});
    }
    await screen.idle();
    observe("end", {
      closed: backend.argsOf("EditorClose").slice(closedFrom).map(([t]) => name(t)),
      ready: backend.argsOf("EditorReady").slice(readyFrom).map(([t]) => name(t)),
      opened: h.arrive ? screen.$<HTMLImageElement>("#shot")?.getAttribute("src") === url : null,
      errors,
    });
  } catch (error) {
    observe("thrown", String(error));
  } finally {
    screen?.dispose();
    window.removeEventListener("error", onError);
    spy.mockRestore();
  }
}

oracleProperty({
  id: "no image",
  resolve: (h: Blind) => h,
  driver: driveBlind,
  timeout: 300_000,
  model: blindModel,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement:
      "画像を受け取れていない画面では、どんな入力の並びでも、esc（⇧ といっしょでも）と Go からの「閉じる」のほかは何も効かない（ほかのキー・メニューのコピー・ドラッグは、何も描かず、道具・色・太さも替えず、何も送らず、そのキーのふつうの働きも止めない）。esc と Go からの「閉じる」は、Go がいま出している画像を聞いて、出していればその画像を、何度閉じようとしても1回だけ閉じてもらい、何も出していなければ何もしない。聞いている間に画像が届いたら、Go が答えた画像は閉じず、届いた画像をふつうに開く。",
    authority:
      "editor.test.tsx「出すべき画像がないあいだは、esc のほかのキーもマウスも効かない」「画像を受け取れていない画面でも、%s で、Go がいま出している画像を閉じてもらう」「画像を受け取れていない画面で esc を続けて押しても、EditorClose は 1 回だけ」「画像を受け取れていなくて、Go も何も出していなければ、esc では何もしない」「Go にいま出している画像を聞いているあいだに画像が届いたら、その画像は閉じない」",
    limits: "Go に聞けなかった場合と、届いた画像を開いたあとの操作は見ない。⇧esc が閉じることは委ねられた判断。",
  },
  histories: {
    arbitrary: blindArb,
    states: BLIND_STATES,
    measured: [],
    runs: 20,
    fixedSeeds: [1],
    bases: 1,
    constructed: [
      { name: "esc twice, Go shows an image", enters: ["esc with no image", "closed the shown image", "closed twice"], build: (): Blind => ({ goShows: true, events: [B("esc"), B("esc"), B("wait")], arrive: false }) },
      { name: "Go closes, Go shows nothing", enters: ["Go closes with no image", "Go shows nothing"], build: (): Blind => ({ goShows: false, events: [B("go close"), B("wait")], arrive: false }) },
      { name: "an image arrives while asking", enters: ["an image arrives while asking", "esc with no image"], build: (): Blind => ({ goShows: true, events: [B("esc")], arrive: true }) },
      { name: "other keys", enters: ["other input with no image"], build: (): Blind => ({ goShows: true, events: [B("key", 0), B("key", 2), B("drag"), B("menu copy"), B("wait")], arrive: false }) },
    ],
    fixed: [],
  },
  reached: blindReached,
  check: (_, trace, expected) => {
    const thrown = valueAt(trace, "thrown");
    if (thrown) return violation("thrown", `例外が出た: ${String(thrown)}`, "no image");
    return (
      differs("blind", "no image", valueAt(trace, "blind"), expected.blind, "画像がないのに、esc のほかの入力が効いた") ??
      differs("end", "no image", valueAt(trace, "end"), expected.end, "画像がない画面の閉じ方が違う") ??
      pass
    );
  },
  calibrations: [
    {
      name: "esc を2回押すと、2回閉じてもらう",
      law: "no image",
      history: { constructed: "esc twice, Go shows an image" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "end" ? { ...o, value: { ...(o.value as object), closed: ["shown", "shown"] } } : o)),
    },
    {
      name: "聞いている間に届いた画像を開いたのに、Go が答えた画像を閉じる",
      law: "no image",
      history: { constructed: "an image arrives while asking" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "end" ? { ...o, value: { ...(o.value as object), closed: ["shown"] } } : o)),
    },
    {
      name: "画像がないのに、⌘C でふつうの働きを止める",
      law: "no image",
      history: { constructed: "other keys" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "blind" ? { ...o, value: { ...(o.value as { prevented: boolean[] }), prevented: [false, true, false] } } : o)),
    },
  ],
});

oracleProperty({
  id: "copy",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement: "どんな操作の並びのあとでも、↵ でコピーされる画像に焼き込まれる注釈は、そのとき画面に見えている注釈と同じ。",
    authority: "docs/usage.md「スクリーンショット」: `↵` で、注釈を入れた画像をコピーして閉じます",
    limits: "画像そのもの（元の解像度で描くこと）と、クリップボードへの送り方は見ない。比べるのは偽の canvas に描かれた注釈。",
  },
  histories: generated(["draw"], [{ name: "a drawn rectangle", enters: ["draw"], prefix: [RECT] }]),
  reached: reachedOf,
  check: (_, trace) => {
    const copy = valueAt(trace, "copy") as { shown: unknown; copied: unknown } | undefined;
    if (!copy) return violation("copy", "コピーの観測がない", "copy");
    return differs("copy", "copy", copy.copied, copy.shown, "コピーの注釈が画面の注釈と違う") ?? pass;
  },
  calibrations: [
    {
      name: "最後の図形がコピーに入らない",
      law: "copy",
      history: { constructed: "a drawn rectangle" },
      corrupt: (trace) =>
        trace.map((o) => {
          if (o.checkpoint !== "copy") return o;
          const copy = o.value as { shown: unknown[]; copied: unknown[] };
          return copy.copied.length ? { ...o, value: { ...copy, copied: copy.copied.slice(0, -1) } } : o;
        }),
    },
  ],
});

oracleProperty({
  id: "no error",
  ...COMMON,
  owns: ["src/features/editor/create-editor.ts#createEditor"],
  law: {
    statement: "どんな操作の並びでも、注釈画面は例外もコンソールのエラーも出さない。",
    authority: "docs/usage.md「スクリーンショット」の操作表: どの操作も、その結果を約束している（正しい操作の途中で止まらないことを含む）",
    limits: "Go への呼び出しが失敗する場合（テストの Go の代わりは、いつも成功を返す）は並びにない。",
  },
  histories: generated(["draw"], [{ name: "a drawn rectangle", enters: ["draw"], prefix: [RECT] }]),
  reached: reachedOf,
  check: (_, trace) => differs("errors", "no error", valueAt(trace, "errors"), [], "エラーが出た") ?? pass,
  calibrations: [
    {
      name: "コンソールにエラーが出る",
      law: "no error",
      history: { constructed: "a drawn rectangle" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "errors" ? { ...o, value: ["boom"] } : o)),
    },
  ],
});
