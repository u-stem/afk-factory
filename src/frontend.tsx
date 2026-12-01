/**
 * This file is the entry point for the React app, it sets up the root
 * element and renders the App component to the DOM.
 *
 * It is included in `src/index.html`.
 */

import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "./App";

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
// In production Bun inlines `import.meta.hot.data` as `{}`, so a fresh root is created.
const hotData: { root?: Root } = import.meta.hot.data;
(hotData.root ??= createRoot(elem)).render(app);
