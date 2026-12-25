/*
この oracle は、注釈の画面の窓の見た目と、帯のボタン・画像・入力欄の細かい所の約束を受け持つ。
画像の大きさは editor-fit.oracle.test.tsx、カーソルと、帯のボタンの働きは editor.oracle.test.tsx が受け持つ。
受け持つコードは src/features/editor/editor.tsx#Editor。

```ts
帯の空いている所をつかむ            // → ウィンドウが動く。ボタンの上では動かない
道具を選ぶ                          // → 選んだボタンだけが、ほかと違って見える
取り消せるものがない                 // → ボタンが薄くなり、マウスを載せても変わらない
```

見た目は、値でなく性質で約束する。値（帯のすき間が 14px など）を写すと、デザインを変えるたびに 2 か所を直すことになり、
間違いを見つける力も増えない。だから、組の間は組の中より広い、選んだものは選んでいないものと違う、のように、比べて言う。

- 窓の見た目（window look）
- 帯と入力欄の細かい所（toolbar details）

モデルは、並びから、どのボタンが選ばれ、どれが押せず、入力欄が出ているかだけを答える。ドライバーは、本物の CSS を当てはめた
指定（src/test/look.ts）を、部品ごと・状態ごとに記録し、どれが性質を破るかは check だけが決める。
*/
import { flush } from "solid-js";
import { differs, oracleProperty, pass, violation, type Observation } from "@tanstack/oracles";
import { SHOT } from "../../test/backend";
import { inheritedLook, lookOf, type Look } from "../../test/look";
import { openEditor } from "../../test/screen";
import { backend } from "../../test/setup";

// ── 並びとモデル ───────────────────────────────────────────

const TOOLS = [["矢印", "A"], ["囲い", "R"], ["テキスト", "T"]];
const COLORS = [["赤", "#ff3b30"], ["黄", "#ffcc00"], ["緑", "#34c759"], ["青", "#0a84ff"], ["黒", "#1b1c1f"], ["白", "#ffffff"]];
const SIZES = ["小", "中", "大"];
// closed は画像がないとき、drawn は囲いを 1 つ描いたあと、undone はそれを取り消したあと、typing は文字を打っている途中。
const SCENES = ["closed", "empty", "drawn", "undone", "typing"] as const;
type History = { scene: (typeof SCENES)[number]; tool: number; color: number; size: number };
const HISTORIES: History[] = Array.from({ length: 15 }, (_, i) => ({ scene: SCENES[i % 5], tool: Math.floor(i / 5), color: i % 6, size: (i + Math.floor(i / 3)) % 3 }));
const nameOf = (h: History) => `${h.scene}, ${TOOLS[h.tool][0]}・${COLORS[h.color][0]}・${SIZES[h.size]}`;

const BUTTONS = [...TOOLS.map((_, i) => `道具 ${i + 1}`), ...COLORS.map((_, i) => `色 ${i + 1}`), ...SIZES.map((_, i) => `太さ ${i + 1}`), "やり直し 1", "やり直し 2", "コピー"];
function simulate({ scene, tool, color, size }: History) {
  const canUndo = scene === "drawn";
  const canRedo = scene === "undone";
  // 文字は、テキストの道具で打つ。
  const now = scene === "typing" ? 2 : tool;
  return {
    pressed: [`道具 ${now + 1}`, `色 ${color + 1}`, `太さ ${size + 1}`],
    disabled: [...(canUndo ? [] : ["やり直し 1"]), ...(canRedo ? [] : ["やり直し 2"])],
    frame: scene !== "closed",
    input: scene === "typing",
  };
}

// ── ドライバー ─────────────────────────────────────────────

type Observe = (checkpoint: string, value: unknown) => void;
type Button = { name: string; title: string; idle: Look; hover: Look; focus: Look; drag?: string; disabled: boolean; fill: string; mark: Look; markColor?: string };
type Seen = { shell: Look; toolbar: Look; drag?: string; groups: Look[]; buttons: Button[]; stage: Look; frame: Look; layers: Look[]; input: Look; page: Look };
let token = 1_500_000;

async function driver(h: History, observe: Observe) {
  const shot = { ...SHOT, id: `shot-${++token}`, url: `/plugin/screenshot/image/shot-${token}`, token };
  const screen = await openEditor(backend, h.scene === "closed" ? null : shot);
  try {
    const click = (id: string) => {
      screen.click(screen.$("#" + id)!);
      flush();
    };
    if (h.scene === "drawn" || h.scene === "undone") {
      click("tool-rect");
      screen.drag([100, 100], [300, 200]);
      flush();
      if (h.scene === "undone") click("undo");
    }
    click(`tool-${["arrow", "rect", "text"][h.scene === "typing" ? 2 : h.tool]}`);
    click(`color-${h.color + 1}`);
    click(`size-${h.size + 1}`);
    if (h.scene === "typing") {
      screen.press(200, 200);
      screen.release(200, 200);
      flush();
      screen.write("文字");
      flush();
    }
    const toolbar = screen.$("#toolbar")!;
    const groups = [...toolbar.querySelectorAll('[role="group"]')];
    const buttons = [...toolbar.querySelectorAll("button")].map((el): Button => {
      const group = el.closest('[role="group"]');
      const mark = el.querySelector("span");
      const [w, hh] = [mark?.style.width, mark?.style.height];
      return {
        name: group ? `${group.getAttribute("aria-label")} ${[...group.children].indexOf(el) + 1}` : el.textContent!.trim(),
        title: el.title,
        idle: lookOf(el),
        hover: lookOf(el, "hover"),
        focus: lookOf(el, "focus"),
        drag: inheritedLook(el, "--wails-draggable"),
        disabled: el.disabled,
        fill: el.style.backgroundColor,
        // ボタンの中の小さいもの（道具はキーの文字、太さは丸）。
        mark: mark ? { ...lookOf(mark), ...(w ? { width: w } : {}), ...(hh ? { height: hh } : {}) } : {},
        markColor: mark ? inheritedLook(mark, "color") : undefined,
      };
    });
    observe("look", {
      page: lookOf(document.body),
      shell: lookOf(toolbar.parentElement!),
      toolbar: lookOf(toolbar),
      drag: inheritedLook(toolbar, "--wails-draggable"),
      groups: groups.map((g) => lookOf(g)),
      buttons,
      stage: lookOf(screen.$("#stage")!),
      frame: lookOf(screen.$("#frame")!),
      layers: ["#shot", "#canvas"].map((id) => lookOf(screen.$(id)!)),
      input: lookOf(screen.input()),
    } satisfies Seen);
    observe("details", {
      titles: buttons.map((b) => b.title),
      dots: buttons.filter((b) => b.name.startsWith("太さ")).map((b) => [b.mark.width, b.mark.height]),
      draggable: screen.image().getAttribute("draggable"),
      spellcheck: screen.input().getAttribute("spellcheck"),
    });
  } finally {
    screen.dispose();
  }
}

// ── 法則 ─────────────────────────────────────────────────

const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const px = (value: string | undefined) => (/^-?[\d.]+(px)?$/.test(value ?? "") ? parseFloat(value!) : NaN);
const sides = (look: Look, name: string, suffix = "") => ["top", "right", "bottom", "left"].map((side) => px(look[`${name}-${side}${suffix}`]));
const clear = (color: string | undefined) => color === undefined || color === "transparent";
const lined = (look: Look, name: string) => px(look[`${name}-width`]) > 0 && !["none", undefined].includes(look[`${name}-style`]) && !clear(look[`${name}-color`]);
const center = (look: Look) => look.display === "grid" && look["place-items"] === "center";
const inRow = (look: Look) => look.display === "flex" && (look["flex-direction"] ?? "row") === "row" && look["align-items"] === "center";
const same = (a: Look, b: Look) => JSON.stringify(a) === JSON.stringify(b);
const rest = /^minmax\(0(px)?, *1fr\)$/;

// 性質の一覧。名前と、成り立っているか。
function rulesOf(seen: Seen, want: ReturnType<typeof simulate>): [string, boolean][] {
  const { shell, toolbar, groups, buttons, stage, frame, layers, input, page } = seen;
  const rows = (shell["grid-template-rows"] ?? "").match(/minmax\([^)]*\)|\S+/g) ?? [];
  const kind = (name: string) => buttons.filter((b) => b.name.startsWith(name));
  const tools = [...kind("道具"), ...kind("太さ"), ...kind("やり直し")];
  const swatches = kind("色");
  const copy = buttons.at(-1)!;
  const isPressed = (b: Button) => want.pressed.includes(b.name);
  const isOff = (b: Button) => want.disabled.includes(b.name);
  const plain = tools.find((b) => !isPressed(b) && !isOff(b));
  const ringed = (look: Look) => lined(look, "outline") && px(look["outline-offset"]) > 0;
  const bare = (look: Look) => sides(look, "border", "-width").every((n) => n === 0);
  const gap = px(groups[0].gap);
  return [
    ["窓の高さいっぱいに、帯・画像・案内を縦に 3 段で並べ、残りを画像が使う", shell.height === "100%" && shell.display === "grid" && rows.length === 3 && px(rows[0]) > 0 && rest.test(rows[1]) && px(rows[2]) > 0],
    ["案内が長くても、画像の列はウィンドウの幅のまま、はみ出した所は切れる", rest.test(shell["grid-template-columns"] ?? "") && shell.overflow === "hidden"],

    ["帯の空いた所をつかむと、ウィンドウが動く", seen.drag === "drag"],
    ["ボタンの上をつかんでも、ウィンドウは動かない", buttons.every((b) => b.drag === "no-drag")],
    ["帯の部品は横一列で、縦は中央にそろう", [toolbar, ...groups].every(inRow)],
    ["組と組の間は、組の中のすき間より広い", gap > 0 && px(toolbar.gap) > gap && groups.every((g) => px(g.gap) === gap)],
    ["帯の両端に余白がある", px(toolbar["padding-left"]) > 0 && px(toolbar["padding-right"]) > 0],
    ["帯と画像の間に線がある", lined(toolbar, "border-bottom")],
    ["コピーのボタンは、帯の右の端に寄る", copy.idle["margin-left"] === "auto"],

    ["道具・太さ・やり直しのボタンは同じ大きさで、帯に収まる", tools.every((b) => px(b.idle.width) > 0 && b.idle.width === tools[0].idle.width && b.idle.height === tools[0].idle.height && px(b.idle.height) < px(rows[0]))],
    ["ボタンの絵と丸は、ボタンの中央にある", tools.every((b) => center(b.idle) && sides(b.idle, "padding").every((n) => n === 0))],
    ["ボタンに、ブラウザの付ける枠はなく、角は丸い", buttons.every((b) => bare(b.idle) && parseFloat(b.idle["border-radius"]) > 0)],
    ["選んでいないボタンに地の色はなく、マウスを載せると付く", tools.filter((b) => !isPressed(b)).every((b) => b.idle["background-color"] === "transparent" && (isOff(b) || !clear(b.hover["background-color"])))],
    ["選んだ道具と太さは、地の色と絵の色の両方で、選んでいないものと見分けられる", !plain || tools.filter(isPressed).every((b) => !clear(b.idle["background-color"]) && !!plain.idle.color && !!b.idle.color && b.idle.color !== plain.idle.color)],
    ["マウスを載せただけのボタンは、選んだボタンと見分けられる", !plain || tools.filter(isPressed).every((b) => plain.hover.color !== b.idle.color)],
    ["押せないボタンは薄く、マウスを載せても変わらない。押せるボタンは薄くない", tools.every((b) => (isOff(b) ? px(b.idle.opacity) > 0 && px(b.idle.opacity) < 1 && same(b.idle, b.hover) : b.idle.opacity === undefined))],
    ["キーで選んだボタンとコピーには、少し離れた囲みが出る。選ばなければ出ない", [...tools, copy].every((b) => ringed(b.focus) && !lined(b.idle, "outline"))],
    [
      "道具のキーの文字は、ボタンの右下の隅に、絵より小さく、弱い色で、読める太さで出る",
      kind("道具").every(
        (b) =>
          b.idle.position === "relative" && b.mark.position === "absolute" && [b.mark.right, b.mark.bottom].every((v) => px(v) >= 0 && px(v) <= 4) &&
          px(b.mark["font-size"]) < px(page["font-size"] ?? "14px") * 0.75 && px(b.mark["font-weight"]) >= 500 && !!b.mark.color && b.mark.color !== b.idle.color,
      ),
    ],

    ["色のボタンは、その色の丸で、余白も枠もない", swatches.every((b, i) => b.fill === COLORS[i][1] && px(b.idle.width) > 0 && b.idle.width === b.idle.height && b.idle["border-radius"] === "50%" && sides(b.idle, "padding").every((n) => n === 0))],
    ["黒と白の丸も、帯に溶けないよう、丸の内側に縁がある", swatches.every((b) => /^inset 0 0 0 [\d.]+px rgba\(/.test(b.idle["box-shadow"] ?? ""))],
    ["選んだ色にだけ、丸から離れた輪が付く", swatches.every((b) => (isPressed(b) ? ringed(b.idle) : !lined(b.idle, "outline")))],
    ["選んだ色の輪は、となりの丸に重ならない", swatches.filter(isPressed).every((b) => px(b.idle["outline-width"]) + px(b.idle["outline-offset"]) <= px(b.idle["margin-left"]) + px(b.idle["margin-right"]) + gap && px(b.idle["margin-left"]) === px(b.idle["margin-right"]))],
    ["太さの丸は、ボタンの絵と同じ色の丸で、大きさのとおりに出る", kind("太さ").every((b) => b.mark.display === "block" && b.mark["border-radius"] === "50%" && b.mark["background-color"]?.toLowerCase() === "currentcolor" && b.mark.width === b.mark.height)],

    ["コピーのボタンは、帯に収まる高さで、文字の両側に余白がある", px(copy.idle.height) > 0 && px(copy.idle.height) < px(rows[0]) && px(copy.idle["padding-left"]) > 0 && px(copy.idle["padding-right"]) > 0],
    ["コピーのボタンは、ほかのボタンと違う地の色で、文字の色はそれと違う", !clear(copy.idle["background-color"]) && !!copy.idle.color && copy.idle.color !== copy.idle["background-color"] && buttons.every((b) => b === copy || b.idle["background-color"] !== copy.idle["background-color"])],
    ["コピーの文字は、画面の文字と同じ書体で、本文より小さく太い", copy.idle.font === "inherit" && px(copy.idle["font-size"]) < 14 && px(copy.idle["font-weight"]) >= 600],
    ["コピーのボタンは、マウスを載せると明るさが変わる", copy.idle.filter === undefined && /^brightness\((?!1\))/.test(copy.hover.filter ?? "")],

    ["画像は、残りの場所の中央に出て、はみ出した所は切れる", center(stage) && stage.overflow === "hidden"],
    ["画像のまわりは、帯と違う地の色で、画像の端には影が付く", !clear(stage["background-color"]) && stage["background-color"] !== page["background-color"] && !!frame["box-shadow"]],
    ["画像と、注釈を描く所は、ぴったり重なる", frame.position === "relative" && layers.every((l) => l.position === "absolute" && ["top", "left"].every((s) => px(l[s]) === 0) && l.width === "100%" && l.height === "100%")],
    ["指やペンで引いても、画面は動かない", layers[1]["touch-action"] === "none"],
    ["画像がないときだけ、画像の所を隠す", (frame.display !== "none") === want.frame],

    ["入力欄は、打っているときだけ、画像の上に重なって出る", input.position === "absolute" && (input.display !== "none") === want.input],
    ["入力欄は、文字だけが見え、余白も枠も地の色もない", bare(input) && sides(input, "padding").every((n) => n === 0) && input["background-color"] === "transparent"],
    ["入力欄のまわりには、文字から離れた囲みが出る", ringed(input)],
    ["入力欄は、手で大きさを変えられず、行を折り返さず、中で動かない", input.resize === "none" && input["white-space"] === "pre" && input.overflow === "hidden"],
    ["打つ所の印は、文字と同じ色", input["caret-color"]?.toLowerCase() === "currentcolor"],
  ];
}

const change = (checkpoint: string, by: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: by(o.value) } : o));
const button = (name: string, by: (b: Button) => Partial<Button>) => change("look", (v: Seen) => ({ ...v, buttons: v.buttons.map((b) => (b.name === name ? { ...b, ...by(b) } : b)) }));
const states = [...SCENES, ...TOOLS.map(([name]) => name), ...COLORS.map(([name]) => name), ...SIZES];

oracleProperty({
  id: "window look",
  resolve: (h: History) => h,
  model: simulate,
  driver,
  label: nameOf,
  timeout: 300_000,
  reached: (h: History) => new Set([h.scene, TOOLS[simulate(h).pressed[0] === "道具 3" ? 2 : h.tool][0], COLORS[h.color][0], SIZES[h.size]]),
  owns: ["src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "注釈の画面は、上の帯・画像・下の案内の 3 段でウィンドウを埋め、案内が長くても画像の位置は変わらない。帯の空いた所をつかむとウィンドウが動き、ボタンの上では動かない。帯の部品は横一列で、組と組の間は組の中より広く、コピーは右の端に寄る。選んだ道具・色・太さ、押せないボタン、マウスを載せたボタン、キーで選んだボタンは、どれも、ほかと見分けられる。キーの文字や色の輪は、絵やとなりの色に重ならない。画像・注釈・入力欄はぴったり重なり、入力欄は文字と、そのまわりの囲みだけが見える。",
    authority:
      "Decision by togana (GitHub togana), 2026-12-25: 注釈の画面の見た目は、値でなく性質で約束する（帯の空いた所をつかむと窓が動く、選んだ道具が見分けられる、画像・注釈・入力欄が重なる、など）; editor.tsx の styles の説明「下の案内が長くても、画像の位置が動かないよう…」「帯の空いているところをつかむと、ウィンドウを動かせる」「黒と白の丸が、暗い帯・明るい帯に溶けないようにする」",
    limits:
      "CSS に書いてある指定を見る。ブラウザがそれをどう並べ、どの画素にするかは見ない。値そのもの（すき間の px、色の濃さ、丸みの大きさ）は約束しない。ブラウザがはじめから持つ見た目と、ダークモードの色は見ない。下の案内の見た目は、ほかの画面と同じ部品（ui/hints.tsx）なので、ここでは見ない。",
  },
  histories: { enumerated: HISTORIES, states, measured: [] },
  check: (_, trace, expected) => {
    const seen = valueAt(trace, "look") as Seen | undefined;
    if (!seen) return violation("look", "見た目の観測がない", "window look");
    const names = differs("look", "window look", seen.buttons.map((b) => b.name), BUTTONS, "帯に並ぶボタンが違う");
    if (names) return names;
    const broken = rulesOf(seen, expected).filter(([, holds]) => !holds).map(([name]) => name);
    return differs("look", "window look", broken, [], `見た目が約束と違う: ${broken.join(" / ")}`) ?? pass;
  },
  calibrations: [
    { name: "帯をつかんでも、ウィンドウが動かない", law: "window look", history: { enumerated: 0 }, corrupt: change("look", (v) => ({ ...v, drag: undefined })) },
    { name: "選んだ道具が、選んでいないものと同じに見える", law: "window look", history: { enumerated: 1 }, corrupt: button("道具 1", (b) => ({ idle: { ...b.idle, color: "#55575d", "background-color": "transparent" } })) },
    { name: "選んだ道具の絵の色が、選んでいないものと同じ", law: "window look", history: { enumerated: 1 }, corrupt: button("道具 1", (b) => ({ idle: { ...b.idle, color: "#55575d" } })) },
    { name: "押せないボタンが、マウスを載せると光る", law: "window look", history: { enumerated: 1 }, corrupt: button("やり直し 1", (b) => ({ hover: { ...b.hover, "background-color": "rgba(0, 0, 0, 0.07)" } })) },
    { name: "選んだ色の輪が、となりの丸に重なる", law: "window look", history: { enumerated: 2 }, corrupt: button("色 3", (b) => ({ idle: { ...b.idle, "outline-offset": "9px" } })) },
    { name: "注釈を描く所が、画像からずれる", law: "window look", history: { enumerated: 2 }, corrupt: change("look", (v) => ({ ...v, layers: [v.layers[0], { ...v.layers[1], top: "4px" }] })) },
    { name: "打っていないのに、入力欄が見えている", law: "window look", history: { enumerated: 1 }, corrupt: change("look", (v) => ({ ...v, input: { ...v.input, display: "block" } })) },
  ],
});

type Details = { titles: string[]; dots: [string, string][]; draggable: string | null; spellcheck: string | null };
oracleProperty({
  id: "toolbar details",
  resolve: (h: History) => h,
  // ボタンの説明に入っているはずの、名前とキー。
  model: () => [...TOOLS, ...COLORS.map(([name], i) => [name, String(i + 1)]), ...SIZES.map((name) => ["太さ・文字の大きさ", name]), ["取り消す", "⌘Z"], ["やり直す", "⇧⌘Z"], ["コピーして閉じる", "↵", "⌘C"]],
  driver,
  label: nameOf,
  timeout: 300_000,
  reached: (h: History) => new Set([h.scene]),
  owns: ["src/features/editor/editor.tsx#Editor"],
  law: {
    statement:
      "帯のボタンにマウスを載せて待つと出る説明には、その名前と、同じ働きのキーが入る（太さは、キーがないので名前だけ）。太さの丸は、小・中・大の順に大きい。スクリーンショットの画像は、ブラウザのドラッグで持ち出せない。入力欄は、つづりを確認しない。",
    authority: "Decision by togana (GitHub togana), 2026-12-25: ボタンの説明には名前とキーが出て、太さの丸は小・中・大の順に大きく、画像はブラウザのドラッグで持ち出せず、入力欄はつづりを確認しない",
    limits: "説明の文のつなぎ方（かっこなど）と、丸の大きさの値は決めない。ドラッグとつづりは、要素の指定（draggable・spellcheck）を見る。キーの働きは editor.oracle.test.tsx が見る。",
  },
  histories: { enumerated: HISTORIES, states: [...SCENES], measured: [] },
  check: (_, trace, expected) => {
    const law = "toolbar details";
    const seen = valueAt(trace, "details") as Details | undefined;
    if (!seen) return violation("details", "説明の観測がない", law);
    // 説明を、名前とキーのほかの文字で区切って読む。
    const words = seen.titles.map((t) => t.split(/[（）:\s]|または/).filter(Boolean));
    const titles = differs("details", law, words, expected, "ボタンの説明が、名前とキーになっていない");
    if (titles) return titles;
    const dots = seen.dots.map(([w, h]) => [px(w), px(h)]);
    if (!dots.every(([w, h], i) => w === h && w > (dots[i - 1]?.[0] ?? 0))) return violation("details", `太さの丸が、小・中・大の順に大きくない: ${JSON.stringify(seen.dots)}`, law);
    return differs("details", law, { draggable: seen.draggable, spellcheck: seen.spellcheck }, { draggable: "false", spellcheck: "false" }, "画像を持ち出せるか、つづりを確認する") ?? pass;
  },
  calibrations: [
    { name: "色のキーが 1 つずれる", law: "toolbar details", history: { enumerated: 1 }, corrupt: change("details", (v) => ({ ...v, titles: v.titles.map((t: string) => t.replace("赤（1）", "赤（2）")) })) },
    { name: "太さの丸が、どれも同じ大きさ", law: "toolbar details", history: { enumerated: 1 }, corrupt: change("details", (v) => ({ ...v, dots: v.dots.map(() => ["8px", "8px"]) })) },
    { name: "画像をドラッグで持ち出せる", law: "toolbar details", history: { enumerated: 1 }, corrupt: change("details", (v) => ({ ...v, draggable: null })) },
    { name: "入力欄が、つづりを確認する", law: "toolbar details", history: { enumerated: 4 }, corrupt: change("details", (v) => ({ ...v, spellcheck: null })) },
  ],
});
