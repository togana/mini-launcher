/*
この oracle は、ランチャーのウィンドウの見た目と、上の帯に出るものと、帯のボタンの約束を受け持つ。
一覧とプレビューの中身は launcher-items.oracle.test.tsx、選び方と実行は launcher.oracle.test.tsx が受け持つ。
受け持つコードは header.tsx の Header、preview.tsx の Preview と PreviewImage、result-list.tsx の ResultList・RowImage・EmptyMessage。

```ts
クリップボード履歴のボタンを押す   // → 履歴に替わり、そのボタンだけが浮いて見える
設定のボタンを 2 回押す            // → 設定画面が出て、元のビューに戻る
設定画面                          // → 検索欄の代わりに、同じ場所に同じ大きさで「設定」と出る
長い行をコピーした履歴を選ぶ       // → プレビューの中で折り返し、下まで送って読める
```

見た目は、値でなく性質で約束する。値（帯のすき間が 12px など）を写すと、デザインを変えるたびに 2 か所を直すことになり、
間違いを見つける力も増えない。だから、検索の文字は行の題と左がそろう、選んだものは選んでいないものと違う、のように、比べて言う。

- 帯の中身（header contents）: 絵、欄か見出し、ビューのボタン、選んだ印
- ウィンドウの見た目（launcher look）

モデルは、押したボタンの並びから、いま出ているビューと、設定画面から戻る先だけを持つ。ドライバーは、本物の CSS を当てはめた指定
（src/test/look.ts）を記録し、どれが性質を破るかは check だけが決める。画面が落ちたことも記録し、どの約束も、落ちたら破れたものとする。
*/
import { vi } from "vitest";
import { differs, oracleProperty, pass, violation, type Observation } from "@tanstack/oracles";
import type { Item, View } from "../api/wails";
import { CLIPBOARD, LAUNCHER, quiet } from "../test/backend";
import { inheritedLook, lookOf, type Look } from "../test/look";
import { openScreen } from "../test/screen";
import { backend } from "../test/setup";
import { GLYPH_SETTINGS } from "../ui/glyph";

type Observe = (checkpoint: string, value: unknown) => void;
const valueAt = (trace: ReadonlyArray<Observation>, checkpoint: string) => trace.find((o) => o.checkpoint === checkpoint)?.value;
const change = (checkpoint: string, by: (value: any) => unknown) => (trace: ReadonlyArray<Observation>) => trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: by(o.value) } : o));
// 画面が落ちたことも、起きたこととして残す。
const recorded = <H,>(drive: (h: H, observe: Observe) => Promise<void>) => async (h: H, observe: Observe) => {
  vi.useFakeTimers();
  try {
    await drive(h, observe);
  } catch (reason) {
    observe("fell", String(reason));
  } finally {
    vi.useRealTimers();
  }
};
const fell = (trace: ReadonlyArray<Observation>, law: string) => differs("fell", law, valueAt(trace, "fell") ?? null, null, "画面が落ちた");

// ── 帯の中身 ─────────────────────────────────────────────

const NOTES: View = { ...LAUNCHER, id: "notes", name: "メモ", glyph: "M3 3", placeholder: "メモを検索" };
const VIEWS = [LAUNCHER, CLIPBOARD, NOTES];
// 押すボタン。数はビューの番号。
type Press = number | "settings";
// views は、Go が渡したビューの数。0 は、取れなかったとき。
type Presses = { views: number; start: number; presses: Press[] };
const buttonsOf = (views: number): Press[] => [...VIEWS.slice(0, views).keys(), "settings"];
const sequences = (views: number, depth: number): Press[][] => (depth ? sequences(views, depth - 1).flatMap((head) => buttonsOf(views).map((b) => [...head, b])) : [[]]);
const PRESSES: Presses[] = [
  ...sequences(3, 3).flatMap((presses) => [0, 1].map((start) => ({ views: 3, start, presses }))),
  { views: 1, start: 0, presses: ["settings", "settings", 0] },
  { views: 0, start: 0, presses: ["settings"] },
];

type Band = { glyph: string | null; field: string | null; title: string | null; buttons: string[]; pressed: string[] };
function follow({ views, start, presses }: Presses): Band[] {
  const band = (at: Press): Band => {
    const view = at === "settings" ? undefined : VIEWS.slice(0, views)[at];
    return {
      glyph: at === "settings" ? GLYPH_SETTINGS : (view?.glyph ?? null),
      // 欄が出ていれば、その案内の文字。見出しが出ていれば、その文字。
      field: at === "settings" ? null : (view?.placeholder ?? ""),
      title: at === "settings" ? "設定" : null,
      buttons: VIEWS.slice(0, views).map((v) => v.name),
      pressed: at === "settings" ? ["設定"] : view ? [view.name] : [],
    };
  };
  let at: Press = start;
  let back: Press = start;
  return [band(at), ...presses.map((press) => {
    const to = press === "settings" && at === "settings" ? back : press;
    if (at !== "settings") back = at;
    return band((at = to));
  })];
}

async function pressAll({ views, start, presses }: Presses, observe: Observe) {
  if (!views) quiet();
  backend.handlers.Views = () => {
    if (!views) throw new Error("用意できない");
    return VIEWS.slice(0, views);
  };
  const screen = await openScreen(backend, VIEWS[start].id, views ? undefined : () => backend.argsOf("Views").length >= 2);
  const shows = (el: Element) => lookOf(el).display !== "none";
  const look = (i: number) => {
    const [field, title, tool] = [screen.input(), screen.$("#title")!, screen.$("#settings-button")!];
    const buttons = [...screen.$("#modes")!.children];
    observe(`press ${i}`, {
      glyph: screen.$("#glyph path")?.getAttribute("d") ?? null,
      field: shows(field) ? field.placeholder : null,
      title: shows(title) ? title.textContent : null,
      buttons: buttons.map((b) => b.textContent),
      pressed: [...buttons, tool].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent || b.getAttribute("aria-label")),
    });
  };
  try {
    look(0);
    for (const [i, press] of presses.entries()) {
      screen.click(press === "settings" ? screen.$("#settings-button")! : screen.$("#modes")!.children[press]);
      await screen.idle();
      look(i + 1);
    }
  } finally {
    screen.dispose();
  }
}

oracleProperty({
  id: "header contents",
  resolve: (h: Presses) => h,
  model: follow,
  driver: recorded(pressAll),
  label: (h: Presses) => `${h.views} views from ${h.start}: ${h.presses.join(" ")}`,
  reached: (h: Presses) => new Set([`${h.views} views`, ...h.presses.map((p) => (p === "settings" ? "settings" : "view"))]),
  owns: ["src/app/header.tsx#Header"],
  law: {
    statement:
      "どのビューでも、上の帯には、そのビューの絵と、欄の案内の文字と、Go の渡したビューの名前のボタンが、渡した順に出る。選んだ印は、いまのビューのボタンにだけ付く。設定画面では、欄の代わりに「設定」の見出しと設定の絵が出て、印は設定のボタンにだけ付く。ビューのボタンを押すと、そのビューに替わる。設定のボタンを押すと設定画面に移り、もう一度押すと、元のビューに戻る。",
    authority: "Decision by togana (GitHub togana), 2026-12-27: 帯にはいまのビューの絵・案内・ボタンが出て、選んだ印は 1 つだけ付き、ボタンでビューと設定画面を替えられる; app.test.tsx「右上のボタンでも切り替えられる」「⌘, で設定画面へ行き、もう一度押すと元のビューへ戻る」; header.tsx の説明「一覧のビューでは検索欄、設定画面では見出しを出す」",
    limits:
      "替えたときに、打った文字と結果がどうなるかと、キーでの切り替えは見ない。ビューの一覧を取れなかったときは、設定画面へ移れることだけを見る（戻る先がないので、もう一度押しても設定画面のまま）。読み上げソフト向けの名前は見ない。",
  },
  histories: { enumerated: PRESSES, states: ["3 views", "1 views", "0 views", "settings", "view"], measured: [] },
  check: (_, trace, expected) => {
    const lost = fell(trace, "header contents");
    if (lost) return lost;
    for (const [i, want] of expected.entries()) {
      const verdict = differs(`press ${i}`, "header contents", valueAt(trace, `press ${i}`), want, "帯に出ているものが、いまのビューか設定画面のものではない");
      if (verdict) return verdict;
    }
    return pass;
  },
  calibrations: [
    { name: "設定画面でも、前のビューのボタンが選ばれたまま", law: "header contents", history: { enumerated: 6 }, corrupt: change("press 3", (v) => ({ ...v, pressed: ["ランチャー", "設定"] })) },
    { name: "設定のボタンをもう一度押すと、いつも最初のビューに戻る", law: "header contents", history: { enumerated: PRESSES.findIndex((h) => h.start === 1 && h.presses.join() === "settings,settings,settings") }, corrupt: change("press 2", () => follow({ views: 3, start: 0, presses: [] })[0]) },
  ],
});

// ── ウィンドウの見た目 ────────────────────────────────────────

const SCENES = ["launcher", "nothing", "text", "image", "blank", "settings", "settings from clipboard"] as const;
type Scene = (typeof SCENES)[number];
const onClipboard = (scene: Scene) => ["text", "image", "blank", "settings from clipboard"].includes(scene);
const expectScene = (scene: Scene) => ({ inSettings: scene.startsWith("settings"), preview: ["text", "image", "blank"].includes(scene) });
type Button = { on: boolean; idle: Look; focus: Look };
type Seen = Record<"page" | "header" | "glyph" | "query" | "hint" | "title" | "modes" | "tool" | "toolHover" | "toolFocus" | "list" | "preview" | "body" | "meta", Look> & { buttons: Button[] } & Partial<Record<"row" | "lead" | "name" | "icon" | "thumb" | "pre" | "img" | "empty", Look>>;

async function photograph(scene: Scene, observe: Observe) {
  const clipboard = onClipboard(scene);
  const [app, copied]: Item[][] = [[{ plugin: "p", id: "1", title: "題", icon: "/icon" }], [{ plugin: "c", id: "1", title: "題", thumb: "/thumb" }]];
  backend.handlers.Search = () => (scene === "nothing" || scene === "blank" ? [] : clipboard ? copied : app);
  backend.handlers.Preview = () => (scene === "image" ? { image: "/image" } : { text: "中身" });
  const screen = await openScreen(backend, clipboard ? "clipboard" : "launcher");
  try {
    if (scene.startsWith("settings")) screen.click(screen.$("#settings-button")!);
    if (scene === "nothing") screen.type("zz");
    await screen.idle();
    const at = (selector: string, state?: "hover" | "focus" | "placeholder") => { const el = screen.$(selector); return el ? lookOf(el, ...(state ? [state] : [])) : undefined; };
    const look = {
      page: lookOf(document.body), header: at("header"), glyph: at("#glyph"), query: at("#query"), hint: at("#query", "placeholder"), title: at("#title"), modes: at("#modes"),
      tool: at("#settings-button"), toolHover: at("#settings-button", "hover"), toolFocus: at("#settings-button", "focus"),
      list: at("#list"), preview: at("#preview"), body: at("#preview-body"), meta: at("#preview-meta"),
      row: at("#row-0"), lead: at("#row-0 > :nth-child(1)"), name: at("#row-0 > :nth-child(2)"), icon: at('#row-0 img[src="/icon"]'), thumb: at('#row-0 img[src="/thumb"]'),
      pre: at("#preview-body pre"), img: at("#preview-body img"), empty: at("#empty"),
      buttons: [...screen.$("#modes")!.children].map((el): Button => ({ on: el.getAttribute("aria-pressed") === "true", idle: lookOf(el), focus: lookOf(el, "focus") })),
    };
    observe("look", Object.fromEntries(Object.entries(look).filter(([, v]) => v)));
  } finally {
    screen.dispose();
  }
}

const px = (value: string | undefined) => (/^-?[\d.]+(px)?$/.test(value ?? "") ? parseFloat(value!) : NaN);
const sides = (look: Look, name: string, suffix = "") => ["top", "right", "bottom", "left"].map((side) => px(look[`${name}-${side}${suffix}`]));
const clear = (color: string | undefined) => color === undefined || color === "transparent";
const lined = (look: Look, name: string) => px(look[`${name}-width`]) > 0 && !["none", undefined].includes(look[`${name}-style`]) && !clear(look[`${name}-color`]);
const ringed = (look: Look) => lined(look, "outline") && px(look["outline-offset"]) > 0;
const bare = (look: Look) => sides(look, "border", "-width").every((n) => n === 0);
const zero = (look: Look, name: string) => sides(look, name).every((n) => n === 0);
const round = (look: Look) => parseFloat(look["border-radius"]) > 0;
const centered = (look: Look) => look.display === "grid" && look["place-items"] === "center";
const fills = (look: Look) => /^1( |$)/.test(look.flex ?? "");

// 性質の一覧。名前と、成り立っているか。
function rulesOf(seen: Seen, want: ReturnType<typeof expectScene>): [string, boolean][] {
  const { page, header, glyph, query, hint, title, modes, tool, toolHover, toolFocus, list, preview, body, meta, buttons, row, lead, name, icon, thumb, pre, img, empty } = seen;
  const base = px((page.font ?? "").split("/")[0]);
  const on = buttons.find((b) => b.on)?.idle;
  const off = buttons.find((b) => !b.on)!.idle;
  return [
    ["帯は横一列で、縦は中央、両端に余白", header.display === "flex" && header["align-items"] === "center" && (header["flex-direction"] ?? "row") === "row" && px(header["padding-left"]) > 0 && header["padding-left"] === header["padding-right"]],
    ["帯の下に線", lined(header, "border-bottom")],
    ["検索の文字は、行の題と左がそろう", px(glyph.width) > 0 && px(header.gap) > 0 && (!row || (header["padding-left"] === row["padding-left"] && glyph.width === lead!.width && header.gap === row.gap))],
    ["絵は、行のアイコンと同じ大きさの枠の中央", centered(glyph) && glyph.height === glyph.width],
    ["絵と打つ所の印は、本文と違う同じ色", !clear(glyph.color) && glyph.color !== page.color && query["caret-color"] === glyph.color],
    ["絵とボタンは縮まない", [glyph, modes, tool].every((l) => l.flex === "none")],
    ["欄は残りの幅を使い、ボタンを押し出さない", fills(query) && px(query["min-width"]) === 0],
    ["見出しは残りの幅を使う", fills(title)],
    ["欄は、文字と打つ所の印だけが見える", bare(query) && px(query["outline-width"]) === 0 && zero(query, "padding") && query["background-color"] === "transparent"],
    ["打った文字は本文の色、案内の文字はそれより弱い色", query.color === page.color && !clear(hint.color) && hint.color !== query.color],
    ["欄と見出しは、同じ大きさと字間の、本文より大きい文字", query.font === "inherit" && query["font-size"] === title["font-size"] && query["letter-spacing"] === title["letter-spacing"] && !!query["letter-spacing"] && px(query["font-size"]) > base],
    ["見出しは太い", px(title["font-weight"]) >= 600],
    ["一覧では欄、設定では見出しだけ", (query.display === "none") === want.inSettings && (title.display === "none") !== want.inSettings],
    ["ビューのボタンは、地の色と丸い角のある 1 つの組に、横に並ぶ", modes.display === "flex" && !clear(modes["background-color"]) && round(modes) && sides(modes, "padding").every((n) => n > 0)],
    ["ビューのボタンは、枠がなく、角が丸く、文字のまわりに余白があり、本文と同じ書体で小さい", buttons.every(({ idle: l }) => bare(l) && round(l) && sides(l, "padding").every((n) => n > 0) && l.font === "inherit" && px(l["font-size"]) < base)],
    ["選んだビューだけが、地の色と文字の色と影で浮いて見える", off["background-color"] === "transparent" && !off["box-shadow"] && !!off.color && (!on || (!clear(on["background-color"]) && !!on["box-shadow"] && !!on.color && on.color !== off.color))],
    ["設定のボタンは、枠も余白もない丸い角の正方形で、絵が中央", centered(tool) && bare(tool) && zero(tool, "padding") && round(tool) && tool.width === tool.height && px(tool.width) > 0],
    ["設定のボタンは、選ぶかマウスを載せると、地の色と絵の色が変わる", !clear(toolHover["background-color"]) && toolHover.color === page.color && (want.inSettings ? tool["background-color"] === toolHover["background-color"] && tool.color === toolHover.color : tool["background-color"] === "transparent" && !!tool.color && tool.color === off.color)],
    ["設定のボタンは、ビューの組に寄る。重ならない", px(tool["margin-left"]) < 0 && px(tool["margin-left"]) + px(header.gap) > 0],
    ["キーで選んだボタンに囲み", [toolFocus, ...buttons.map((b) => b.focus)].every(ringed) && [tool, ...buttons.map((b) => b.idle)].every((l) => !lined(l, "outline"))],
    ["プレビューは、中身と下の情報の 2 段。残りを中身が使う", (preview.display === "none" || preview.display === "grid") && /^minmax\(0(px)?, *1fr\) auto$/.test(preview["grid-template-rows"] ?? "")],
    ["一覧とプレビューの間に線", lined(preview, "border-left")],
    ["プレビューはプレビューのあるビューだけ", (preview.display !== "none") === want.preview],
    ["画像でなければ、長い中身は送って読める", !!img || body.overflow === "auto"],
    ["文字は、改行と空白のまま、長い行は折り返す", !pre || (pre["white-space"] === "pre-wrap" && pre["overflow-wrap"] === "anywhere")],
    ["文字は、本文より小さい等幅で、まわりに余白", !pre || (/monospace$/.test(pre.font) && px(pre.font.split("/")[0]) < base && zero(pre, "margin") && sides(pre, "padding").every((n) => n > 0) && px(pre["padding-left"]) === px(meta["padding-left"]))],
    ["タブの幅は、ブラウザの既定（8）より狭い", !pre || px(pre["tab-size"]) < 8],
    ["文字は、選べて、カーソルも文字用", !pre || (pre["-webkit-user-select"] === "text" && pre.cursor === "text" && page["-webkit-user-select"] === "none")],
    ["画像は、余白の内側の中央に、全体が収まる", !img || (centered(body) && sides(body, "padding").every((n) => n > 0) && img["max-width"] === "100%" && img["max-height"] === "100%" && px(img["min-height"]) === 0)],
    ["画像の端が、地の色と影と丸い角で分かる", !img || (!clear(img["background-color"]) && img["background-color"] !== page["background-color"] && !!img["box-shadow"] && round(img))],
    ["行がないときの言葉は、一覧とプレビューを覆い、中央に、弱い色で出る", !empty || (empty.position === "absolute" && ["top", "right", "bottom", "left"].every((x) => px(empty[x]) === 0) && centered(empty) && empty["text-align"] === "center" && empty["background-color"] === page["background-color"] && !!empty.color && empty.color !== page.color)],
    ["言葉は改行のまま。端に付かず、行間が本文より広い、本文より小さい文字", !empty || (empty["white-space"] === "pre-line" && zero(empty, "margin") && px(empty["padding-left"]) > 0 && px(empty["padding-left"]) === px(empty["padding-right"]) && px(empty["padding-bottom"]) > 0 && px(empty["font-size"]) < base && Number(empty["line-height"]) > 1.3)],
    ["一覧は、設定画面では隠れる", (list.display === "none") === want.inSettings],
    ["プレビューのあるビューの行の題は、ないビューより小さく細い", !name || (want.preview ? px(name["font-size"]) < base && px(name["font-weight"]) < 500 : name["font-size"] === undefined && px(name["font-weight"]) >= 500)],
    ["アイコンはそのまま、サムネイルは枠いっぱいに切り抜き、端が分かる", (!icon || (icon.width === lead!.width && clear(icon["background-color"]))) && (!thumb || (thumb.width === lead!.width && thumb["object-fit"] === "cover" && !clear(thumb["background-color"])))],
  ];
}

oracleProperty({
  id: "launcher look",
  resolve: (scene: Scene) => scene,
  model: expectScene,
  driver: recorded(photograph),
  label: (scene: Scene) => scene,
  reached: (scene: Scene) => new Set([scene]),
  owns: ["src/app/header.tsx#Header", "src/features/launcher/preview.tsx#Preview", "src/features/launcher/preview.tsx#PreviewImage", "src/features/launcher/result-list.tsx#ResultList", "src/features/launcher/result-list.tsx#RowImage", "src/features/launcher/result-list.tsx#EmptyMessage"],
  law: {
    statement:
      "どのビューと設定画面でも、上の帯の部品は横一列に並び、検索の文字は、行の題と左がそろう。検索欄と見出しは、同じ場所に、同じ大きさの文字で替わって出る。欄は残りの幅を使い、絵とボタンは縮まない。欄に見えるのは、文字と、それより弱い色の案内と、打つ所の印だけ。選んだビュー、選んだかマウスを載せた設定のボタン、キーで選んだボタンは、どれも、ほかと見分けられる。プレビューは、プレビューのあるビューでだけ、一覧と線で分かれて出て、下の情報を除いた残りを中身が使う。文字の中身は、本文より小さい等幅で、改行と空白のまま折り返し、長ければ送って読め、マウスで選べる。画像は、余白の内側の中央に全体が収まり、端が見分けられる。プレビューのあるビューの行の題は、ないビューより小さい。行がないときの言葉は、一覧とプレビューを覆い、中央に、改行のまま出る。上の帯の両端には余白があり、下には線がある。絵と打つ所の印は、本文と違う同じ色で、欄と見出しの文字は本文より大きく、見出しは太い。ビューのボタンは、本文より小さい文字で、地の色のある丸い組にまとまり、設定のボタンは丸い角の正方形で、組に寄るが重ならない。どのボタンにも、ブラウザの付ける枠はない。文字の中身のまわりには余白があり、タブの幅はブラウザの既定より狭い。プレビューのあるビューの行の題は、ないビューより細い。行のアイコンはそのまま、サムネイルは枠いっぱいに切り抜いて、端が見分けられる。行がないときの言葉は、本文より弱い色の小さい文字で、端に付かず、行間は本文より広い。設定画面では、一覧は出ない。",
    authority: "Decision by togana (GitHub togana), 2026-12-27: ランチャーの見た目は、値でなく性質で約束する（検索の文字は行の題と左がそろう、選んだものは見分けられる、画像は全体が収まる、など）; header.tsx の説明「一覧のビューでは検索欄、設定画面では見出しを出す」",
    limits:
      "CSS に書いてある指定を見る。ブラウザがそれをどう並べ、どの画素にするかは見ない。値そのもの（すき間の px、色の濃さ、丸みの大きさ）は約束しない。ブラウザがはじめから持つ見た目と、ダークモードの色は見ない。行のほかの見た目と下の情報・案内・設定画面の見た目（ui/styles.ts、ui/hints.tsx、settings-panel.tsx）は、ここでは見ない。",
  },
  histories: { enumerated: [...SCENES], states: [...SCENES], measured: [] },
  check: (_, trace, want) => {
    const lost = fell(trace, "launcher look");
    if (lost) return lost;
    const seen = valueAt(trace, "look") as Seen | undefined;
    if (!seen) return violation("look", "見た目の観測がない", "launcher look");
    const broken = rulesOf(seen, want).filter(([, holds]) => !holds).map(([rule]) => rule);
    return differs("look", "launcher look", broken, [], `見た目が約束と違う: ${broken.join(" / ")}`) ?? pass;
  },
  calibrations: [
    { name: "見出しが、検索欄より小さい", law: "launcher look", history: { enumerated: SCENES.indexOf("settings") }, corrupt: change("look", (v) => ({ ...v, title: { ...v.title, "font-size": "14px" } })) },
    { name: "検索の文字と、行の題の左がずれる", law: "launcher look", history: { enumerated: SCENES.indexOf("launcher") }, corrupt: change("look", (v) => ({ ...v, glyph: { ...v.glyph, width: "28px", height: "28px" } })) },
    { name: "選んだビューが、選んでいないものと同じに見える", law: "launcher look", history: { enumerated: SCENES.indexOf("text") }, corrupt: change("look", (v) => ({ ...v, buttons: v.buttons.map((b: Button) => ({ ...b, idle: v.buttons[0].idle })) })) },
    { name: "高い画像が、下にはみ出す", law: "launcher look", history: { enumerated: SCENES.indexOf("image") }, corrupt: change("look", (v) => ({ ...v, img: { ...v.img, "max-height": undefined } })) },
    { name: "設定画面でも、検索欄が出たまま", law: "launcher look", history: { enumerated: SCENES.indexOf("settings from clipboard") }, corrupt: change("look", (v) => ({ ...v, query: { ...v.query, display: "block" } })) },
  ],
});
