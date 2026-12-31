/**
 * 録画のコマンド(`tools/recording/main.ts`)が、`AFK_SCREENSHOTS_DIR` を渡されたときに、文書の例の台本の画面を、
 * 2つの幅の明るい配色で撮ることを確かめる。1枚が撮れなくても、途中で止められても、撮れた画像を残すことも確かめる。
 *
 * 本物の Chromium が要るので、`bun test` ではなく、ここに置く。
 * 見本は、コマンドが自分で起こす。共有のサーバーは使わない。
 */

import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { exampleScript, runTool, test } from "./recording-tool";

test.describe.configure({ timeout: 90_000 });

async function runCommand(folder: string, script: string, stopAt?: string) {
  const shots = join(folder, "shots");
  const result = await runTool(
    folder,
    script,
    { AFK_SCREENSHOTS_DIR: shots },
    stopAt,
  );
  return { ...result, shots, files: (await readdir(shots)).toSorted() };
}

// 画像の大きさと、左上の隅の明るさ(0 から 255)と、濃い点の割合と、
// 中ほどの列に濃い点がない行が続く、いちばん長い高さを読む。
async function look(page: Page, file: string) {
  const bytes = Buffer.from(await Bun.file(file).arrayBuffer());
  await page.setContent(
    `<img src="data:image/png;base64,${bytes.toString("base64")}">`,
  );
  return page.locator("img").evaluate(async (node: HTMLImageElement) => {
    await node.decode();
    const canvas = document.createElement("canvas");
    canvas.width = node.naturalWidth;
    canvas.height = node.naturalHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("No 2d context");
    context.drawImage(node, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const values = Array.from({ length: data.length / 4 }, (_, index) => {
      const [red = 0, green = 0, blue = 0] = data.subarray(
        index * 4,
        index * 4 + 3,
      );
      return (red + green + blue) / 3;
    });
    let blank = 0;
    let longestBlank = 0;
    for (let row = 0; row < canvas.height; row += 1) {
      const middle = values.slice(
        Math.round((row + 0.3) * canvas.width),
        Math.round((row + 0.7) * canvas.width),
      );
      blank = middle.some((value) => value < 128) ? 0 : blank + 1;
      longestBlank = Math.max(longestBlank, blank);
    }
    return {
      longestBlank,
      width: canvas.width,
      height: canvas.height,
      corner: values[0] ?? 0,
      dark: values.filter((value) => value < 128).length / values.length,
    };
  });
}

test("the example screens of the document are captured in two widths and light colors", async ({
  folder,
  page,
}) => {
  const result = await runCommand(folder, await exampleScript("const screens"));

  expect([result.exitCode, result.left], result.errors).toEqual([0, []]);
  expect(result.files).toEqual([
    "1-narrow.png",
    "1-wide.png",
    "2-narrow.png",
    "2-wide.png",
    "screens.json",
  ]);
  expect(await Bun.file(join(result.shots, "screens.json")).json()).toEqual({
    screens: [{ name: "タスクの詳細" }, { name: "タスクの追加" }],
  });
  const [wide, narrow, wideDialog, narrowDialog] = [
    await look(page, join(result.shots, "1-wide.png")),
    await look(page, join(result.shots, "1-narrow.png")),
    await look(page, join(result.shots, "2-wide.png")),
    await look(page, join(result.shots, "2-narrow.png")),
  ];
  // 1つ目は、`fullPage` を省いたので、見えている範囲より下も入る。
  expect([wide.width, narrow.width]).toEqual([1280, 375]);
  expect(narrow.height).toBeGreaterThan(812);
  for (const { corner, dark } of [wide, narrow]) {
    expect(corner).toBeGreaterThan(200);
    // 白紙ではなく、文字などの濃い点がある。
    expect(dark).toBeGreaterThan(0.005);
    expect(dark).toBeLessThan(0.5);
  }
  // 見えている範囲の下にあるモックアップの枠(広げる前の高さは480ほど)も、白いままでは写らない。
  expect(wide.longestBlank).toBeLessThan(300);
  // 2つ目は、`fullPage: false` なので、見えている範囲だけになる。
  expect([
    [wideDialog.width, wideDialog.height],
    [narrowDialog.width, narrowDialog.height],
  ]).toEqual([
    [1280, 800],
    [375, 812],
  ]);
});

test("a screen that fails leaves the others, and opens nothing outside the preview", async ({
  folder,
}) => {
  let requests = 0;
  const outside = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => {
      requests += 1;
      return new Response("outside");
    },
  });
  try {
    const result = await runCommand(
      folder,
      `export const screens = [
        {
          name: "外",
          path: "/",
          open: async ({ page, width }) => {
            if (width === "wide") await page.goto("${outside.url.href}");
          },
        },
        { name: "ない画面", path: "/items/:gone" },
        { name: "設定", path: "/settings" },
      ];`,
    );

    expect([requests, result.exitCode, result.left]).toEqual([0, 1, []]);
    expect(result.files).toEqual([
      "1-narrow.png",
      "3-narrow.png",
      "3-wide.png",
      "screens.json",
    ]);
    expect(result.errors).toContain('Could not capture "外" (wide)');
    expect(result.errors).toContain("The preview has no scene /items/:gone");
    expect(result.errors).toContain("3 of 6 screenshots failed.");
  } finally {
    await outside.stop(true);
  }
});

test("a screen that never finishes, or is too large, is left out", async ({
  folder,
}) => {
  const result = await runCommand(
    folder,
    `export const screens = [
      {
        name: "終わらない",
        path: "/settings",
        open: ({ width }) => width === "wide" && new Promise(() => {}),
      },
      {
        name: "大きい",
        path: "/settings",
        open: ({ page, width }) => page.evaluate((wide) => {
          const canvas = document.createElement("canvas");
          canvas.width = wide ? 1280 : 1;
          canvas.height = wide ? 2000 : 17000;
          canvas.style.display = "block";
          document.body.replaceChildren(canvas);
          if (!wide) return;
          // 縮まない絵にして、大きさの上限を超えさせる。
          const context = canvas.getContext("2d");
          const image = context.createImageData(1280, 2000);
          image.data.forEach((_, index) => {
            image.data[index] = index % 4 === 3 ? 255 : Math.random() * 256;
          });
          context.putImageData(image, 0, 0);
        }, width === "wide"),
      },
      { name: "設定", path: "/settings" },
    ];`,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([1, []]);
  expect(result.files).toEqual([
    "1-narrow.png",
    "3-narrow.png",
    "3-wide.png",
    "screens.json",
  ]);
  expect(result.errors).toContain(
    'Could not capture "終わらない" (wide): The operation timed out.',
  );
  expect(result.errors).toMatch(
    /"大きい" \(wide\): The image is too large \(1280x2000 px/,
  );
  expect(result.errors).toMatch(
    /"大きい" \(narrow\): The image is too large \(\d+x17000 px/,
  );
});

test("a command stopped on the way keeps the captured images and stops the preview", async ({
  folder,
}) => {
  const started = join(folder, "started");
  const result = await runCommand(
    folder,
    `export const screens = [
      { name: "設定", path: "/settings" },
      {
        name: "終わらない画面",
        path: "/",
        open: async ({ page }) => {
          await Bun.write(${JSON.stringify(started)}, "started");
          await page.waitForTimeout(600_000);
        },
      },
    ];`,
    started,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([1, []]);
  expect(result.files).toEqual(["1-narrow.png", "1-wide.png", "screens.json"]);
  expect(result.errors).toContain("Stopped by SIGTERM.");
  expect(result.errors).not.toContain("Could not capture");
});
