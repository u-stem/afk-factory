/**
 * 見本の画面を本物の Chromium で開き、台本の操作を録画する。
 */

import { type Browser, chromium, type Page } from "@playwright/test";

import { type PreviewProcess, startPreview } from "./preview-process";
import {
  isOutsidePreview,
  type PreviewScenes,
  sceneUrl,
} from "./preview-report";
import type { RecordingScript } from "./script";

// 画面と録画の大きさ。
const SIZE = { width: 1280, height: 800 } as const;

// 画面の絵が、この間隔で続けて同じなら、描き終えたとみなす。登場の動きと、遅れて届くデータを待つため。
const SETTLE_INTERVAL_MS = 300;
const SETTLE_SAME_COUNT = 2;
// 動き続ける部品がある画面では、絵が揃わない。ここまで待ったら録り始める。
const SETTLE_LIMIT_MS = 5000;

// 画面を描き終えるまで待つ。見出し(h1)は、ルーターの読み込みが終わった後にしか出ない。
async function waitUntilPainted(page: Page): Promise<void> {
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  const deadline = performance.now() + SETTLE_LIMIT_MS;
  let previous = await page.screenshot();
  let same = 0;
  while (same < SETTLE_SAME_COUNT && performance.now() < deadline) {
    await Bun.sleep(SETTLE_INTERVAL_MS);
    const current = await page.screenshot();
    same = current.equals(previous) ? same + 1 : 0;
    previous = current;
  }
}

// 録画は、`recordVideo` ではなく `page.screencast` で録る。
// `recordVideo` は、ページを作ったときから録り、最初のコマが、読み込みの白い画面になるため。
async function film(
  browser: Browser,
  scenes: PreviewScenes,
  script: RecordingScript,
  output: string,
): Promise<void> {
  const outside = (target: URL) => isOutsidePreview(target, scenes.url);
  // サービスワーカーの要求は、`route` で断れないので、動かさない。
  const context = await browser.newContext({
    viewport: SIZE,
    serviceWorkers: "block",
  });
  await context.route(outside, (route) => route.abort());
  await context.routeWebSocket(outside, (socket) => socket.close());
  const page = await context.newPage();
  await page.goto(sceneUrl(scenes, script.path));
  await waitUntilPainted(page);
  await page.screencast.start({ path: output, size: SIZE });
  await script.default({ page, url: scenes.url });
  await page.screencast.stop();
}

// 止める合図が来たら、`work` の終わりを待たずに失敗にする。
async function unlessStopped<T>(
  signal: AbortSignal,
  work: Promise<T>,
): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([work, promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/**
 * 見本を起こし、台本の操作を録り、成否によらずブラウザと見本を片づける。
 *
 * ブラウザを先に起こす。入っていないときに、見本を作らずに終わるため。
 *
 * @param options.script 流す台本。
 * @param options.output 録画を書くファイルの絶対パス。
 * @param options.signal 途中で止める合図。片づけてから、合図の理由で失敗する。
 * @throws ブラウザか ffmpeg が入っていないとき、見本が起動しないとき、台本が失敗したとき。
 */
export async function record(options: {
  readonly script: RecordingScript;
  readonly output: string;
  readonly signal: AbortSignal;
}): Promise<void> {
  const { script, output, signal } = options;
  // シグナルは、呼ぶ側が受けて `signal` で伝える。Playwright に任せると、見本を片づける前に終わる。
  const browser = await chromium.launch({
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
  let preview: PreviewProcess | undefined;
  try {
    signal.throwIfAborted();
    preview = await startPreview();
    const scenes = await unlessStopped(signal, preview.ready);
    await unlessStopped(signal, film(browser, scenes, script, output));
  } finally {
    try {
      await browser.close();
    } finally {
      await preview?.stop();
    }
  }
}
