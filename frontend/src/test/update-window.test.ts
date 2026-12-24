import { expect, test } from "vitest";
import page from "../../../assets/update-window.html?raw";

// 更新の窓（assets/update-window.html）を開き、アプリからの知らせを送れるようにする。
function openWindow() {
  const parsed = new DOMParser().parseFromString(page, "text/html");
  const script = parsed.querySelector("script")!;
  script.remove();
  document.body.innerHTML = parsed.body.innerHTML;
  const handlers = new Map<string, (event: { data: unknown }) => void>();
  const wails = { Events: { On: (name: string, handler: (event: { data: unknown }) => void) => handlers.set(name, handler), Emit() {} } };
  new Function("window", script.textContent!)({ wails, _wails: { invoke() {} } });
  return {
    send: (name: string, data?: unknown) => handlers.get(`wails:updater:${name}`)!({ data }),
    notes: document.getElementById("notes")!,
  };
}

test.each(["available", "ready"])("リリースノートのリンクは、押せない文字と URL で出す（%s）", (state) => {
  const { send, notes } = openWindow();
  const link = "[**直し**](https://example.com/a?b=1&c=2)";
  send("update-available", { version: "2026.1224.0", notes: `# ${link}\n\n${link}\n\n* ${link} by @x\n\n1. ${link}\n\n| ${link} |\n| --- |\n| ${link} |` });
  if (state === "ready") send("update-ready");
  expect(document.getElementById("root")!.dataset.state).toBe(state);
  expect(notes.querySelector("a, [href], [onclick]")).toBeNull();
  expect(notes.textContent!.split("直し（https://example.com/a?b=1&c=2）")).toHaveLength(7);
  expect(notes.querySelectorAll("strong")).toHaveLength(6);
});

test("ノートに書かれた HTML タグ・URL・画像は、要素にせず、文字で出す", () => {
  const { send, notes } = openWindow();
  const text = "<img src=x onerror=y> <details> https://example.com/a <https://example.com/b>";
  const line = `${text} ![絵](https://example.com/c.png)`;
  send("update-available", { version: "2026.1224.0", notes: `# ${line}\n\n${line}\n\n* ${line}\n\n1. ${line}\n\n| ${line} |\n| --- |\n| ${line} |\n\n\`\`\`\n${line}\n\`\`\`` });
  expect(notes.querySelector(":not(h1, p, ul, ol, li, table, tbody, tr, th, td, pre, code)")).toBeNull();
  expect(notes.textContent!.split(text)).toHaveLength(8);
});

// ノートの欄の中身を、上から「ノードの名前: 文字」で並べる。ブロックの外に文字やコメントが置かれていれば、
// それも並ぶ（ブロックの間の空白は除く）。
const shown = (notes: HTMLElement) =>
  [...notes.childNodes]
    .filter((node) => node.nodeName !== "#text" || node.textContent!.trim() !== "")
    .map((node) => `${node.nodeName}: ${node.textContent}`);

// GitHub が自動で作るノートの形。1 行目に、設定ファイルの場所を書いた HTML コメントが入る。
const GENERATED = [
  "<!-- Release notes generated using configuration in .github/release.yml at 9366e982e397bf2a9b888df2e8c879b559f77c60 -->",
  "",
  "## What's Changed",
  "* fix: 直し by @x in https://example.com/pull/1",
  "",
  "",
  "**Full Changelog**: https://example.com/compare/v1...v2",
].join("\n");

test.each(["available", "ready"])("GitHub が自動で作るノートの、1 行目の HTML コメントは出さない（%s）", (state) => {
  const { send, notes } = openWindow();
  send("update-available", { version: "2026.1224.0", notes: GENERATED });
  if (state === "ready") send("update-ready");
  expect(document.getElementById("root")!.dataset.state).toBe(state);
  expect(shown(notes)).toEqual([
    "H2: What's Changed",
    "UL: fix: 直し by @x in https://example.com/pull/1",
    "P: Full Changelog: https://example.com/compare/v1...v2",
  ]);
});

test.each<[string, string, string[]]>([
  ["前後に空白がある", " \u3000<!-- c -->\t\u00a0\n本文", ["P: 本文"]],
  ["行末が CRLF", "<!-- c -->\r\n## 見出し\r\n本文", ["H2: 見出し", "P: 本文"]],
  ["中身がない", "<!---->\n本文", ["P: 本文"]],
  ["<!--> だけ", "<!-->\n本文", ["P: 本文"]],
  ["<!---> だけ", "<!--->\n本文", ["P: 本文"]],
  ["--!> で閉じている", "<!-- c --!>\n本文", ["P: 本文"]],
  ["<!--!> で始まって --> で閉じている", "<!--!> c -->\n本文", ["P: 本文"]],
  ["中に -- がある", "<!-- a -- b -->\n本文", ["P: 本文"]],
  ["中に <!-- がもう一度ある", "<!-- a <!-- b -->\n本文", ["P: 本文"]],
  ["中に & < -> \" がある", "<!-- a & b < c -> d \" e -->\n本文", ["P: 本文"]],
  ["段落の途中にある", "前\n<!-- c -->\n後", ["P: 前", "P: 後"]],
  ["箇条書きの間にある", "* 前\n<!-- c -->\n* 後", ["UL: 前", "UL: 後"]],
  ["表の行の後ろにある", "| a |\n| --- |\n| b |\n<!-- c -->\n| d |", ["TABLE: ab", "P: | d |"]],
  ["複数行のインラインコードの途中にある", "`a\n<!-- c -->\nb`", ["P: `a", "P: b`"]],
  ["~~~ の中にある（コードブロックとして描かない）", "~~~\n<!-- c -->\n~~~", ["P: ~~~", "P: ~~~"]],
  ["字下げしたフェンスの中にある（コードブロックとして描かない）", "  ```\n  <!-- c -->\n  ```", ["P:   ```", "P:   ```"]],
  ["字下げしたコードの中にある（コードブロックとして描かない）", "前\n\n    <!-- c -->\n    後", ["P: 前", "P:     後"]],
])("HTML コメント 1 つだけの行は、空行として扱う（%s）", (_, source, blocks) => {
  const { send, notes } = openWindow();
  send("update-available", { version: "2026.1224.0", notes: source });
  expect(shown(notes)).toEqual(blocks);
});

test("HTML コメント 1 つだけの行と空行しかないノートは、ノートがないときと同じに出す", () => {
  const { send, notes } = openWindow();
  send("update-available", { version: "2026.1224.0", notes: "<!-- c -->\n\n  <!-- d -->" });
  expect(notes.innerHTML).toBe("");
});

test.each<[string, string, string[]]>([
  ["コードブロックの中", "```\n<!-- c -->\n```", ["PRE: <!-- c -->"]],
  ["段落のすぐ下のコードブロックの中", "前\n```\n<!-- c -->\n```", ["P: 前", "PRE: <!-- c -->"]],
  ["言語の名前が付き、字下げした ``` では閉じないコードブロックの中", "```html\n  <!-- c -->\n\n  ```\n<!-- d -->", ["PRE:   <!-- c -->\n\n  ```\n<!-- d -->"]],
  ["インラインコードの中", "`<!-- c -->`", ["P: <!-- c -->"]],
  ["文の途中", "前 <!-- c --> 後", ["P: 前 <!-- c --> 後"]],
  ["コメントの後ろに文字がある行", "<!-- c --> 後", ["P: <!-- c --> 後"]],
  ["コメントの前に文字がある行", "前 <!-- c -->", ["P: 前 <!-- c -->"]],
  ["2 つのコメントの間に文字がある行", "<!-- a --> 間 <!-- b -->", ["P: <!-- a --> 間 <!-- b -->"]],
  ["コメントが 2 つ並んだ行", "<!-- a --><!-- b -->\n\n<!-- c --> <!-- d -->", ["P: <!-- a --><!-- b -->", "P: <!-- c --> <!-- d -->"]],
  ["<!--> で終わったコメントの後ろに文字がある行", "<!--> 後 -->", ["P: <!--> 後 -->"]],
  ["--!> で終わったコメントの後ろに文字がある行", "<!-- c --!> 後 -->", ["P: <!-- c --!> 後 -->"]],
  ["<!-- ではない <! で始まる行", "<!x> 後 -->", ["P: <!x> 後 -->"]],
  ["文字参照で書いたコメント", "&lt;!-- c --&gt;\n本文", ["P: &lt;!-- c --&gt; 本文"]],
  ["<!--!> だけの行（閉じていない）", "<!--!>\n本文", ["P: <!--!> 本文"]],
  ["<!---!> だけの行（閉じていない）", "<!---!>\n本文", ["P: <!---!> 本文"]],
  ["閉じていないコメントの後ろの行", "<!-- c\n本文", ["P: <!-- c 本文"]],
  ["開いていないコメントの前の行", "本文\nc -->", ["P: 本文 c -->"]],
  ["複数行にわたるコメント", "<!--\nc\n-->\n本文", ["P: <!-- c --> 本文"]],
])("HTML コメント 1 つだけではない行と、コードブロックの中の行は、書いたとおりに出す（%s）", (_, source, blocks) => {
  const { send, notes } = openWindow();
  send("update-available", { version: "2026.1224.0", notes: source });
  expect(shown(notes)).toEqual(blocks);
});

test.each<[string, string, string[]]>([
  ["半角の空白とタブ", "前\n \t\n後", ["P: 前", "P: 後"]],
  ["全角の空白", "前\n\u3000\n後", ["P: 前", "P: 後"]],
])("空白だけの行は、これまでどおり空行として扱う（%s）", (_, source, blocks) => {
  const { send, notes } = openWindow();
  send("update-available", { version: "2026.1224.0", notes: source });
  expect(shown(notes)).toEqual(blocks);
});
