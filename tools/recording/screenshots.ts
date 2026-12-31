/**
 * 見本の画面を本物の Chromium で開き、台本の `screens` を、広い幅と狭い幅で撮る。
 *
 * 画面の一覧(`screens.json`)を先に書く。途中で止まっても、足りない画像が分かるようにするため。
 * 画像の名前は、並び順の番号と幅で決める(`1-wide.png`、`1-narrow.png`)。
 */

import { rename } from "node:fs/promises";
import { join } from "node:path";

import type { Browser, Page } from "@playwright/test";

import type { PreviewScenes } from "./preview-report";
import { sceneUrl } from "./preview-report";
import {
  newPreviewPage,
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
const IMAGE_TIMEOUT_MS = 25_000;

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

// 画面を、ページの高さまで広げる。
// `fullPage` で撮るだけでは、見えている範囲の下にある枠(iframe)が白いまま写るため。
// 広げるのは1回だけにする。画面の高さに合わせて伸びる部品は、1回でも実物より高く写り、くり返すたびにさらに伸びるため。
// 流して見せるだけでも、高さを元に戻してから撮っても、枠は白く写る。
async function growToPage(page: Page, width: number): Promise<void> {
  const height = await page.evaluate(
    () => document.documentElement.scrollHeight,
  );
  await page.setViewportSize({ width, height });
  await waitUntilStill(page);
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
  const shoot = async () => {
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    await page.goto(sceneUrl(scenes, screen.path));
    await waitForHeading(page);
    await waitUntilStill(page);
    if (screen.open !== undefined) {
      await screen.open({ page, width });
      await waitUntilStill(page);
    }
    if (screen.fullPage) await growToPage(page, viewport.width);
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
