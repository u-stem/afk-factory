/**
 * 見本の画面を本物の Chromium で開き、台本の操作を録画する。
 *
 * 見本とブラウザを起こす所、画面を開く所、描き終えるのを待つ所は、画面を撮る `screenshots.ts` も使う。
 */

import {
  type Browser,
  type BrowserContextOptions,
  chromium,
  type Page,
} from "@playwright/test";

import { type PreviewProcess, startPreview } from "./preview-process";
import {
  isOutsidePreview,
  type PreviewScenes,
  sceneUrl,
} from "./preview-report";
import type { RecordingScript } from "./script";
import { unlessStopped } from "./stop-signal";

// 画面と録画の大きさ。
const SIZE = { width: 1280, height: 800 } as const;

// 画面の絵が、この間隔で続けて同じなら、描き終えたとみなす。登場の動きと、遅れて届くデータを待つため。
const SETTLE_INTERVAL_MS = 300;
const SETTLE_SAME_COUNT = 2;
// 動き続ける部品がある画面では、絵が揃わない。ここまで待ったら、録るか撮る。
const SETTLE_LIMIT_MS = 5000;

/**
 * 画面の見出し(h1)が出るまで待つ。見出しは、ルーターの読み込みが終わった後にしか出ない。
 *
 * モーダルを開いた後は使えない。外の見出しが `aria-hidden` になり、見つからないため。
 *
 * @param page 画面を開いた直後のページ。
 */
export async function waitForHeading(page: Page): Promise<void> {
  await page.getByRole("heading", { level: 1 }).first().waitFor();
}

/** 絵のほかに、描き終えたかを決めるもの。 */
export type StillWatch = {
  /** 読み込みの途中か。途中の間は、絵が同じでも待ち続け、数秒の上限にも数えない。 */
  readonly isLoading: () => boolean;
  /** ページの高さ。見えている範囲の下の動きに気づくために、絵と一緒に比べる。 */
  readonly height: () => Promise<number>;
};

const PICTURE_ONLY: StillWatch = {
  isLoading: () => false,
  height: () => Promise.resolve(0),
};

/**
 * 画面の絵が動かなくなるまで待つ。動き続ける画面では、数秒で待つのをやめる。
 *
 * @param page 待つページ。
 * @param watch 絵のほかに見るもの。省くと、絵だけで決める。
 * @returns 動かなくなったか。待つのをやめたときは false。
 */
export async function waitUntilStill(
  page: Page,
  watch: StillWatch = PICTURE_ONLY,
): Promise<boolean> {
  let deadline = performance.now() + SETTLE_LIMIT_MS;
  let previous = await page.screenshot();
  let previousHeight = await watch.height();
  let same = 0;
  while (same < SETTLE_SAME_COUNT && performance.now() < deadline) {
    const startedAt = performance.now();
    await Bun.sleep(SETTLE_INTERVAL_MS);
    const current = await page.screenshot();
    const height = await watch.height();
    const loading = watch.isLoading();
    if (loading) deadline += performance.now() - startedAt;
    same =
      !loading && height === previousHeight && current.equals(previous)
        ? same + 1
        : 0;
    previous = current;
    previousHeight = height;
  }
  return same >= SETTLE_SAME_COUNT;
}

/**
 * 新しいコンテキストでページを作る。見本の外への要求は、断る。
 *
 * @param browser 起こしたブラウザ。
 * @param scenes 起動した見本。
 * @param options 画面の大きさや配色。
 * @returns まだ何も開いていないページ。
 */
export async function newPreviewPage(
  browser: Browser,
  scenes: PreviewScenes,
  options: Pick<BrowserContextOptions, "viewport" | "colorScheme">,
): Promise<Page> {
  const outside = (target: URL) => isOutsidePreview(target, scenes.url);
  // サービスワーカーの要求は、`route` で断れないので、動かさない。
  const context = await browser.newContext({
    ...options,
    serviceWorkers: "block",
  });
  await context.route(outside, (route) => route.abort());
  await context.routeWebSocket(outside, (socket) => socket.close());
  return context.newPage();
}

// 録画は、`recordVideo` ではなく `page.screencast` で録る。
// `recordVideo` は、ページを作ったときから録り、最初のコマが、読み込みの白い画面になるため。
async function film(
  browser: Browser,
  scenes: PreviewScenes,
  script: RecordingScript,
  output: string,
): Promise<void> {
  const page = await newPreviewPage(browser, scenes, { viewport: SIZE });
  await page.goto(sceneUrl(scenes, script.path));
  await waitForHeading(page);
  await waitUntilStill(page);
  await page.screencast.start({ path: output, size: SIZE });
  await script.default({ page, url: scenes.url });
  await page.screencast.stop();
}

/**
 * ブラウザと見本を起こして `work` を流し、成否によらず片づける。
 *
 * ブラウザを先に起こす。入っていないときに、見本を作らずに終わるため。
 *
 * @param signal 途中で止める合図。片づけてから、合図の理由で失敗する。
 * @param work 見本の画面を使う処理。
 * @throws ブラウザが入っていないとき、見本が起動しないとき、`work` が失敗したとき。
 */
export async function withPreview(
  signal: AbortSignal,
  work: (browser: Browser, scenes: PreviewScenes) => Promise<void>,
): Promise<void> {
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
    await unlessStopped(signal, work(browser, scenes));
  } finally {
    try {
      await browser.close();
    } finally {
      await preview?.stop();
    }
  }
}

/**
 * 見本を起こして、台本の操作を録る。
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
  await withPreview(signal, (browser, scenes) =>
    film(browser, scenes, script, output),
  );
}
