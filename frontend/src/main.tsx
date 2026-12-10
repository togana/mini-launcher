import { render } from "@solidjs/web";
import "./index.css";
import { App } from "./app/app";
import { Editor } from "./features/editor/editor";

// 同じ画面のコードを、ウィンドウごとに出し分ける（main.go がウィンドウの URL に ?window=editor を付ける）。
const editor = new URLSearchParams(location.search).get("window") === "editor";

render(() => (editor ? <Editor /> : <App />), document.getElementById("root")!);
