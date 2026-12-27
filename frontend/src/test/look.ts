import sheet from "../index.css?inline";

// 画面の見た目を、本物の CSS（index.css に Panda が入れるもの）から読む。happy-dom の getComputedStyle は、
// @layer の中や、影・点線・rgba( ) の入った指定を読めないので、ここで当てはめる。
// 読むのは、CSS に書いてある指定だけ。ブラウザがはじめから持つ見た目と、ダークモードは入らない。
export type Look = Record<string, string>;
type Rule = { selector: string; weight: number; declared: [string, string][] };

// かっこの中を除いて、区切りで分ける。
const split = (text: string, at: RegExp) => {
  const out = [""];
  let depth = 0;
  for (const c of text) {
    depth += c === "(" ? 1 : c === ")" ? -1 : 0;
    if (!depth && at.test(c)) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((s) => s.trim()).filter(Boolean);
};

const SIDES = ["top", "right", "bottom", "left"];
const four = (v: string[]) => [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
const line = (name: string, value: string): [string, string][] => {
  const parts = split(value, /\s/);
  const width = parts.find((p) => /^[\d.]+(px)?$/.test(p));
  const style = parts.find((p) => /^(solid|dashed|dotted|none)$/.test(p));
  return [[`${name}-width`, width ?? "0"], [`${name}-style`, style ?? "none"], [`${name}-color`, parts.find((p) => p !== width && p !== style) ?? "currentcolor"]];
};
// まとめて書く指定を、辺ごと・項目ごとに直す。どちらの書き方でも、同じものとして読める。
function expand(name: string, value: string): [string, string][] {
  if (name === "margin" || name === "padding") return four(split(value, /\s/)).map((v, i) => [`${name}-${SIDES[i]}`, v]);
  if (/^(margin|padding)-(inline|block)$/.test(name)) {
    const [a, b = a] = split(value, /\s/);
    const [box, axis] = name.split("-");
    return (axis === "inline" ? ["left", "right"] : ["top", "bottom"]).map((side, i) => [`${box}-${side}`, [a, b][i]]);
  }
  if (name === "inset") return four(split(value, /\s/)).map((v, i) => [SIDES[i], v]);
  if (name === "outline") return line(name, value);
  if (name === "border") return SIDES.flatMap((side) => line(`border-${side}`, value));
  if (/^border-(top|right|bottom|left)$/.test(name)) return line(name, value);
  if (name === "background") return [["background-color", value]];
  return [[name, value]];
}

const rules: Rule[] = [];
// 囲い（@layer）の中へ入りながら、規則を書かれた順に集める。@media などの条件つきのものは読まない。
function collect(css: string) {
  for (let i = 0; i < css.length; ) {
    const open = css.indexOf("{", i);
    if (open < 0) return;
    const head = css.slice(i, open).split(";").at(-1)!.trim();
    let end = open + 1;
    for (let depth = 1; depth; end++) depth += css[end] === "{" ? 1 : css[end] === "}" ? -1 : 0;
    const body = css.slice(open + 1, end - 1);
    if (head.startsWith("@layer")) collect(body);
    else if (!head.startsWith("@")) {
      const declared = split(body, /;/).map((d): [string, string] => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]);
      // 指定の強さ。クラス 1 つに、条件（:is( ) など）が付くほど強い。
      const weight = (head.replace(/\\./g, "").replace(/\([^)]*\)/g, "").match(/[.:[]/g) ?? []).length;
      rules.push({ selector: head.replace(/\u0001/g, "\\{").replace(/\u0002/g, "\\}"), weight, declared });
    }
    i = end;
  }
}
// クラスの名前に入っている波かっこは、囲いと間違えないように、別の文字にしておく。
collect(sheet.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\\\{/g, "\u0001").replace(/\\\}/g, "\u0002"));
const tokens = new Map(rules.flatMap((r) => r.declared.filter(([name]) => /^--(colors|fonts|sizes|spacing)-/.test(name))));
const resolved = (value: string): string => (value.includes("var(--") ? resolved(value.replace(/var\((--[\w-]+)\)/g, (_, name) => tokens.get(name) ?? "?")) : value);

// el が、規則の相手か。Panda のクラスは名前に記号がたくさん入り、happy-dom の matches では読めないものがあるので、クラスは自分で見る。
const matches = (el: Element, selector: string) =>
  split(selector.replace(/\\,/g, "\u0003"), /,/).some((one) => {
    const [, name, rest] = /^\.((?:\\.|[\w\u0003-]|[^\0-\x7f])+)(.*)$/.exec(one) ?? [];
    if (!name) return el.matches(one);
    return el.classList.contains(name.replace(/\\(.)/g, "$1").replace(/\u0003/g, ",")) && (!rest || el.matches(rest.replace(/:hover/g, "[data-hover]")));
  });

// el に当たる指定。states は、マウスを載せた（hover）か、キーで選んだ（focus）か、欄の案内の文字（placeholder）のことにする。
const IMPORTANT = /\s*!important$/;
const MARKS = { hover: "data-hover", focus: "data-focus-visible", placeholder: "data-placeholder" };
export function lookOf(el: Element, ...states: (keyof typeof MARKS)[]): Look {
  const marks = states.map((s) => MARKS[s]);
  marks.forEach((m) => el.setAttribute(m, ""));
  const found = rules.filter((r) => matches(el, r.selector));
  marks.forEach((m) => el.removeAttribute(m));
  found.sort((a, b) => a.weight - b.weight);
  const declared = found.flatMap((r) => r.declared.flatMap(([name, value]) => expand(name, resolved(value))));
  // !important は、強さに関わらず勝つ。
  const strong = declared.filter(([, value]) => IMPORTANT.test(value)).map(([name, value]): [string, string] => [name, value.replace(IMPORTANT, "")]);
  return Object.fromEntries([...declared, ...strong]);
}
// 親から受け継ぐ指定。
export function inheritedLook(el: Element, name: string): string | undefined {
  for (let at: Element | null = el; at; at = at.parentElement) {
    const value = lookOf(at)[name];
    if (value !== undefined && value !== "inherit") return value;
  }
}
