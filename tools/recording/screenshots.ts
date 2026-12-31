/**
 * 見本の画面を本物の Chromium で開き、台本の `screens` を、広い幅と狭い幅で撮る。
 *
 * 画面の一覧(`screens.json`)を先に書く。途中で止まっても、足りない画像が分かるようにするため。
 * 画像の名前は、並び順の番号と幅で決める(`1-wide.png`、`1-narrow.png`)。
 */

import { rename } from "node:fs/promises";
import { join } from "node:path";

import type { Browser, Page, Request } from "@playwright/test";

import type { PreviewScenes } from "./preview-report";
import { sceneUrl } from "./preview-report";
import {
  newPreviewPage,
  type StillWatch,
  waitForHeading,
  waitUntilStill,
  withPreview,
} from "./record";
import type { Screen, ScreenWidth } from "./script";
import { unlessStopped } from "./stop-signal";

const VIEWPORTS: readonly (readonly [
  ScreenWidth,
  { readonly width: number; readonly height: number },
])[] = [
  ["wide", { width: 1280, height: 800 }],
  ["narrow", { width: 375, height: 812 }],
];

// 画面を開くか、台本の操作の相手を待つ時間。既定の30秒では、押す相手がない画面が1つあるだけで、残りを撮る時間がなくなるため。
const ACTION_TIMEOUT_MS = 15_000;
// 1枚にかける時間。`open` が終わらない画面が1つあっても、残りを撮るため。
// 遅い機械では、応答を3秒待つだけの画面でも、25秒に収まらない。
const IMAGE_TIMEOUT_MS = 40_000;

// 画像の上限。超えた画像は、ファクトリーが残さない。
const MAX_IMAGE_SIDE = 16_384;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

// 途中まで書いたファイルを、完成したものと取り違えないように、別の名前で書いてから名前を変える。
async function writeWhole(
  folder: string,
  name: string,
  content: string | Uint8Array,
): Promise<void> {
  const partial = join(folder, `${name}.partial`);
  await Bun.write(partial, content);
  await rename(partial, join(folder, name));
}

const pageHeight = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollHeight);

// 終わっていない要求と、ページの高さを見る。応答を待つ間は絵が動かないので、絵だけでは、読み込みの途中と見分けられないため。
// 何かを開く前に呼ぶ。始まった後の要求は、数えられないため。
function watchLoading(page: Page): StillWatch {
  const pending = new Set<Request>();
  page.on("request", (request) => pending.add(request));
  page.on("requestfinished", (request) => pending.delete(request));
  page.on("requestfailed", (request) => pending.delete(request));
  return {
    isLoading: () => pending.size > 0,
    // `open` で押したリンクの移動と重なると、読めない。どの高さとも違う値にして、待ち続ける。
    height: () => pageHeight(page).catch(() => Number.NaN),
  };
}

// 画面を、ページの高さまで広げる。
// `fullPage` で撮るだけでは、見えている範囲の下にある枠(iframe)が白いまま写るため。
// 広げるのは1回だけにする。画面の高さに合わせて伸びる部品は、1回でも実物より高く写り、くり返すたびにさらに伸びるため。
// 流して見せるだけでも、高さを元に戻してから撮っても、枠は白く写る。
async function growToPage(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: await pageHeight(page) });
}

function assertWithinLimits(image: Buffer): void {
  // PNG の先頭の、幅と高さ。
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  if (
    Math.max(width, height) > MAX_IMAGE_SIDE ||
    image.byteLength > MAX_IMAGE_BYTES
  ) {
    const mib = (image.byteLength / 1024 / 1024).toFixed(1);
    throw new Error(
      `The image is too large (${width}x${height} px, ${mib} MiB). The limits are ${MAX_IMAGE_SIDE} px and ${MAX_IMAGE_BYTES / 1024 / 1024} MiB.`,
    );
  }
}

// 画面を一度開いて、見本に画面のコードをまとめさせる。遅い機械では数秒かかり、最初の1枚だけが、その時間を負うため。
// 開けなくても、撮影へ進む。まとめる処理は見本の中で続き、撮れなければ、画像ごとに理由が出るため。
async function warmUp(
  browser: Browser,
  scenes: PreviewScenes,
  signal: AbortSignal,
): Promise<void> {
  const page = await newPreviewPage(browser, scenes, {});
  try {
    await page.goto(sceneUrl(scenes, "/"), { timeout: ACTION_TIMEOUT_MS });
  } catch (error) {
    // 止める合図の後は、閉じたブラウザの失敗なので、出さずに終わる。
    signal.throwIfAborted();
    console.error(
      "Could not open the preview before capturing:",
      error instanceof Error ? error.message : error,
    );
  } finally {
    await page.context().close();
  }
}

async function capture(
  browser: Browser,
  scenes: PreviewScenes,
  screen: Screen,
  [width, viewport]: (typeof VIEWPORTS)[number],
): Promise<Uint8Array> {
  const page = await newPreviewPage(browser, scenes, {
    viewport,
    colorScheme: "light",
  });
  const watch = watchLoading(page);
  const shoot = async () => {
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    await page.goto(sceneUrl(scenes, screen.path));
    await waitForHeading(page);
    let still = await waitUntilStill(page, watch);
    if (screen.open !== undefined) {
      await screen.open({ page, width });
      still = await waitUntilStill(page, watch);
    }
    if (screen.fullPage) {
      await growToPage(page, viewport.width);
      still = await waitUntilStill(page, watch);
    }
    // 動き続ける画面も撮れるように、失敗にはしない。
    if (!still) {
      console.error(`"${screen.name}" (${width}) was still moving.`);
    }
    return page.screenshot({ fullPage: screen.fullPage });
  };
  try {
    const image = await unlessStopped(
      AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      shoot(),
    );
    assertWithinLimits(image);
    return image;
  } finally {
    await page.context().close();
  }
}

/**
 * 見本を起こし、画面を2つの幅で撮り、成否によらずブラウザと見本を片づける。
 *
 * 1枚撮れなくても、理由を標準エラーに出して、残りを撮る。
 *
 * @param options.screens 撮る画面。
 * @param options.folder 画面の一覧と画像を書くフォルダの絶対パス。
 * @param options.signal 途中で止める合図。片づけてから、合図の理由で失敗する。それまでに撮った画像は残る。
 * @throws ブラウザが入っていないとき、見本が起動しないとき、撮れない画像があったとき。
 */
export async function captureScreens(options: {
  readonly screens: readonly Screen[];
  readonly folder: string;
  readonly signal: AbortSignal;
}): Promise<void> {
  const { screens, folder, signal } = options;
  await writeWhole(
    folder,
    "screens.json",
    JSON.stringify({ screens: screens.map(({ name }) => ({ name })) }),
  );
  await withPreview(signal, async (browser, scenes) => {
    await warmUp(browser, scenes, signal);
    let failed = 0;
    for (const [index, screen] of screens.entries()) {
      for (const size of VIEWPORTS) {
        const [width] = size;
        try {
          const image = await capture(browser, scenes, screen, size);
          await writeWhole(folder, `${index + 1}-${width}.png`, image);
        } catch (error) {
          // 止める合図の後は、閉じたブラウザの失敗が続くだけなので、出さずに終わる。
          signal.throwIfAborted();
          failed += 1;
          console.error(
            `Could not capture "${screen.name}" (${width}):`,
            error instanceof Error ? error.message : error,
          );
        }
      }
    }
    if (failed > 0) {
      const total = screens.length * VIEWPORTS.length;
      throw new Error(`${failed} of ${total} screenshots failed.`);
    }
  });
}
