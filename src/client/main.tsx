/**
 * 管理画面の起点。App を #root に描画する。
 *
 * `src/client/index.html` から読み込まれる。
 */

import "./index.css";

import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";

import { App } from "@/client/app/App";

const elem = document.getElementById("root");
if (elem === null) {
  throw new Error("Root element #root is missing from index.html");
}

const app = (
  <StrictMode>
    <App />
  </StrictMode>
);

// https://bun.com/docs/bundler/hot-reloading#import-meta-hot-data
// 本番では Bun が `import.meta.hot.data` を `{}` に置き換えるので、毎回 root を作る。
const hotData: { root?: Root } = import.meta.hot.data;
(hotData.root ??= createRoot(elem)).render(app);
