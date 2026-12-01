/**
 * Entry point of the admin UI. Renders the App component into #root.
 *
 * Loaded from `src/client/index.html`.
 */

import "./index.css";

import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "@/client/presentation/App";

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
