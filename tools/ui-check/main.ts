/**
 * 画面を撮って確かめる道具。`bun ui-check` で動かす。
 *
 * 本番モードのサーバーを空いているポートで起動し、Bun.WebView で各画面を撮る。
 * 画像は .ui-check/<実行時刻>/ に保存する。画面で console.error が出たら失敗する。
 * 仕組みと使い方は CLAUDE.md の「フロントエンド」にある。
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ACCENT_STORAGE_KEY } from "@/client/lib/accent";
import { THEME_STORAGE_KEY } from "@/client/lib/theme";
import {
  buildScenarios,
  parseFilters,
  type Scenario,
  scenarioName,
} from "./scenarios";

const REPO_ROOT = join(import.meta.dir, "..", "..");

// motion の JS で動く登場の動き(サイドバー、約 0.7 秒)は Web Animations に出ないので、
// 読み込みからこの時間がたつまで待ってから撮る。
const SETTLE_MS = 1000;

const RENDER_TIMEOUT_MS = 10_000;

// 見出しが現れ、CSS と Web Animations の動きが終わるまで待つ。
const WAIT_FOR_RENDER = `new Promise((resolve) => {
  const check = () =>
    document.querySelector("h1") ? resolve(true) : requestAnimationFrame(check);
  check();
}).then(() =>
  Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
).then(() => true)`;

function heightFor(width: number): number {
  return width <= 480 ? 844 : 800;
}

async function startServer(): Promise<{
  url: string;
  stop: () => Promise<void>;
}> {
  const server = Bun.spawn(["bun", "src/server/main.ts"], {
    cwd: REPO_ROOT,
    env: { ...process.env, NODE_ENV: "production", PORT: "0" },
    stdout: "pipe",
    stderr: "inherit",
  });
  const stop = async () => {
    server.kill();
    await server.exited;
  };

  // 起動のログに出る URL から、実際に割り当てられたポートを知る。
  const decoder = new TextDecoder();
  let output = "";
  for await (const chunk of server.stdout) {
    output += decoder.decode(chunk, { stream: true });
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(output)?.[0];
    if (url !== undefined) return { url, stop };
  }
  await stop();
  throw new Error(`Server exited before printing its URL:\n${output}`);
}

async function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  const timeout = Bun.sleep(RENDER_TIMEOUT_MS).then(() => {
    throw new Error(`Timed out after ${RENDER_TIMEOUT_MS} ms: ${label}`);
  });
  return Promise.race([promise, timeout]);
}

async function capture(
  view: Bun.WebView,
  baseUrl: string,
  scenario: Scenario,
): Promise<Blob> {
  await view.resize(scenario.width, heightFor(scenario.width));

  // 描画前のインラインスクリプトが読む値を、先に保存しておく。
  await view.navigate(baseUrl);
  await view.evaluate(
    `(localStorage.setItem(${JSON.stringify(THEME_STORAGE_KEY)}, ${JSON.stringify(scenario.theme)}),
      localStorage.setItem(${JSON.stringify(ACCENT_STORAGE_KEY)}, ${JSON.stringify(scenario.accent)}),
      true)`,
  );

  const startedAt = performance.now();
  await view.navigate(new URL(scenario.path, baseUrl).href);
  await withTimeout(view.evaluate(WAIT_FOR_RENDER), scenarioName(scenario));
  await Bun.sleep(Math.max(0, SETTLE_MS - (performance.now() - startedAt)));

  const image = await view.screenshot();
  if (!(image instanceof Blob)) throw new Error("Expected a Blob screenshot");
  return image;
}

function describeArg(arg: unknown): string {
  return typeof arg === "string" ? arg : JSON.stringify(arg);
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    path: { type: "string" },
    theme: { type: "string" },
    accent: { type: "string" },
    width: { type: "string" },
  },
  strict: true,
});
const scenarios = buildScenarios(parseFilters(values));

const outDir = join(
  REPO_ROOT,
  ".ui-check",
  new Date().toISOString().replaceAll(":", "-"),
);
await mkdir(outDir, { recursive: true });

const errors: string[] = [];
let current = "";
const server = await startServer();
try {
  await using view = new Bun.WebView({
    console: (type, ...args) => {
      if (type === "error") {
        errors.push(`${current}: ${args.map(describeArg).join(" ")}`);
      }
    },
  });
  for (const scenario of scenarios) {
    current = scenarioName(scenario);
    const file = join(outDir, `${current}.png`);
    await Bun.write(file, await capture(view, server.url, scenario));
    console.log(file);
  }
} finally {
  await server.stop();
}

if (errors.length > 0) {
  console.error("Console errors on the page:");
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}
console.log(`${scenarios.length} screenshots in ${outDir}`);
