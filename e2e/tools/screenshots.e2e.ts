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

// コマンドは、160秒で自分で止まる。その理由を読めるように、長くする。
test.describe.configure({ timeout: 180_000 });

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

// 画像の大きさと、左上の隅の明るさ(0 から 255)と、濃い点の割合と、見本のモックアップの青い点線の色の点の数を読む。
// 点線の色(`tools/showcase/mockup.html` の `#2563eb`)は、枠の中だけにあるので、枠が白いまま写ると0になる。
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
    let mockupBlue = 0;
    for (let at = 0; at < data.length; at += 4) {
      if (data[at] === 0x25 && data[at + 1] === 0x63 && data[at + 2] === 0xeb) {
        mockupBlue += 1;
      }
    }
    return {
      mockupBlue,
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
  // 見えている範囲の下にあるモックアップの枠も、白いままでは写らない。
  expect(wide.mockupBlue).toBeGreaterThan(1000);
  expect(narrow.mockupBlue).toBeGreaterThan(1000);
  // 2つ目は、`fullPage: false` なので、見えている範囲だけになる。
  expect([
    [wideDialog.width, wideDialog.height],
    [narrowDialog.width, narrowDialog.height],
  ]).toEqual([
    [1280, 800],
    [375, 812],
  ]);
});

test("a part that arrives late is waited for in both widths", async ({
  folder,
  page,
}) => {
  const result = await runCommand(
    folder,
    `export const screens = [
      {
        name: "遅いモックアップ",
        path: "/items/:design-redone/runs",
        open: async ({ page }) => {
          await page.route("**/api/**/mockup", async (route) => {
            await Bun.sleep(3000);
            await route.continue();
          });
          await page.reload();
          await page.getByRole("heading", { level: 1 }).first().waitFor();
        },
      },
    ];`,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([0, []]);
  for (const name of ["1-wide.png", "1-narrow.png"]) {
    const { mockupBlue } = await look(page, join(result.shots, name));
    expect(mockupBlue, name).toBeGreaterThan(1000);
  }
});

// 読み込みを待つ時間は、動き続ける画面を待つ上限(5秒)に数えない。広げると、もう一度待つので、広げずに確かめる。
test("a response slower than the limit for moving screens is waited for", async ({
  folder,
  page,
}) => {
  const result = await runCommand(
    folder,
    `export const screens = [
      {
        name: "とても遅い応答",
        path: "/settings",
        fullPage: false,
        open: async ({ page }) => {
          await page.route("**/api/slow", async (route) => {
            await Bun.sleep(7000);
            await route.fulfill({ body: "" });
          });
          await page.evaluate(() => {
            void fetch("/api/slow").then(() => {
              document.body.replaceChildren();
              document.body.style.background = "#2563eb";
            });
          });
        },
      },
    ];`,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([0, []]);
  for (const name of ["1-wide.png", "1-narrow.png"]) {
    const { mockupBlue } = await look(page, join(result.shots, name));
    expect(mockupBlue, name).toBeGreaterThan(1000);
  }
});

test("the first image does not wait for the preview to bundle its code", async ({
  folder,
}) => {
  const result = await runCommand(
    folder,
    `export const screens = [
      {
        name: "設定",
        path: "/settings",
        fullPage: false,
        open: async ({ page, width }) => {
          const ms = await page.evaluate(
            () => performance.getEntriesByType("navigation")[0].responseEnd,
          );
          console.error(width + " answered in " + Math.round(ms) + "ms");
        },
      },
    ];`,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([0, []]);
  const read = (pattern: RegExp) => Number(pattern.exec(result.errors)?.[1]);
  const bundled = read(/Bundled page in (\d+)ms/);
  expect(bundled, result.errors).toBeGreaterThan(0);
  // まとめるのを待った画面は、応答が届くまでに、まとめる時間より長くかかる。
  expect(read(/wide answered in (\d+)ms/), result.errors).toBeLessThan(bundled);
});

// 遅い機械で時間がかかる代わりに、`open` で待つ。
// 画面を開いてから数えて25秒まで待つ。決めた長さを足すと、遅い機械では1枚の上限に届くため。
test("an image that takes longer than 25 seconds is captured", async ({
  folder,
}) => {
  const result = await runCommand(
    folder,
    `export const screens = [
      {
        name: "時間のかかる画面",
        path: "/settings",
        fullPage: false,
        open: async ({ page, width }) => {
          if (width !== "wide") return;
          const elapsed = await page.evaluate(() => performance.now());
          await Bun.sleep(Math.max(0, 25_000 - elapsed));
        },
      },
    ];`,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([0, []]);
  expect(result.files).toEqual(["1-narrow.png", "1-wide.png", "screens.json"]);
});

test("a part that opens below the visible area is waited for", async ({
  folder,
  page,
}) => {
  const result = await runCommand(
    folder,
    `export const screens = [
      {
        name: "下で開く節",
        path: "/settings",
        open: ({ page }) => page.evaluate(() => {
          const section = document.createElement("div");
          let height = 2000;
          section.style.height = height + "px";
          document.body.replaceChildren(section);
          const timer = setInterval(() => {
            height += 100;
            section.style.height = height + "px";
            if (height === 5000) clearInterval(timer);
          }, 100);
        }),
      },
    ];`,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([0, []]);
  for (const name of ["1-wide.png", "1-narrow.png"]) {
    const { height } = await look(page, join(result.shots, name));
    expect(height, name).toBeGreaterThanOrEqual(5000);
  }
});

test("a screen that keeps moving is captured, with a note", async ({
  folder,
}) => {
  const result = await runCommand(
    folder,
    `export const screens = [
      {
        name: "動き続ける",
        path: "/settings",
        fullPage: false,
        open: ({ page, width }) => width === "wide" && page.evaluate(() => {
          let step = 0;
          setInterval(() => {
            step += 1;
            document.body.style.background = step % 2 ? "red" : "blue";
            document.body.style.paddingTop = step % 200 + "px";
          }, 70);
        }),
      },
    ];`,
  );

  expect([result.exitCode, result.left], result.errors).toEqual([0, []]);
  expect(result.files).toEqual(["1-narrow.png", "1-wide.png", "screens.json"]);
  expect(result.errors).toContain('"動き続ける" (wide) was still moving.');
  expect(result.errors).not.toContain("(narrow)");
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
