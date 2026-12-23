/**
 * 状況のタブの操作の録画を、キーボードだけで再生できることと、幅 390 の画面でページを横にはみ出させないことを確かめる。
 * 読めなかったときに、キーボードで読み直せることも確かめる。
 *
 * 再生の操作はブラウザの部品で、録画は鍵付きの API から読む。どちらも、本物のブラウザでしか確かめられない。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";
import { RECORDED_TITLE } from "@tools/showcase/recordings";

import { openScreen } from "./screen";

// 録画を読み終え、大きさが分かるまで待つ。
async function openVideo(page: Page) {
  await openScreen(page, showcasePath("/items/:recorded/runs"), RECORDED_TITLE);
  const video = page.getByLabel("2回目の操作の録画");
  await expect(video).toBeVisible();
  await expect
    .poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState))
    .toBeGreaterThan(0);
  return video;
}

test("a recording waits for the person, and plays from the keyboard", async ({
  page,
}) => {
  const video = await openVideo(page);
  const paused = () => video.evaluate((node: HTMLVideoElement) => node.paused);
  expect(await paused()).toBe(true);

  await page.getByRole("button", { name: /^2回目/ }).focus();
  // 見出しのボタンから Tab で進み、録画に届くまでの間に、PR のリンクなどがある。
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(video).toBeFocused({ timeout: 100 });
  }).toPass();
  await page.keyboard.press("Space");

  await expect
    .poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime))
    .toBeGreaterThan(0);
});

test("an attempt without a recording tells why in one sentence", async ({
  page,
}) => {
  await openVideo(page);

  await page.getByRole("button", { name: /^1回目/ }).press("Enter");

  await expect(
    page.getByText("録画のコマンドが失敗したため録画を残せませんでした。"),
  ).toBeVisible();
});

test.describe("when the recording cannot be read at first", () => {
  const RECORDING_API = /\/api\/work-items\/[^/]+\/runs\/[^/]+\/recording$/;
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: RECORDING_API }] },
  });

  test("reloading from the keyboard shows the recording and moves the focus to it", async ({
    page,
  }) => {
    await page.route(RECORDING_API, (route) => route.abort(), { times: 1 });
    await openScreen(
      page,
      showcasePath("/items/:recorded/runs"),
      RECORDED_TITLE,
    );
    const failure = page.getByText("録画を読み込めませんでした");
    await expect(failure).toBeVisible();

    await page.getByRole("button", { name: "再読み込み" }).press("Enter");

    const video = page.getByLabel("2回目の操作の録画");
    await expect(video).toBeVisible();
    await expect(video).toBeFocused();
    await expect(failure).toHaveCount(0);
  });
});

test.describe("on a narrow screen", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a recording stays inside the page", async ({ page }) => {
    const video = await openVideo(page);
    const box = await video.boundingBox();

    expect(
      await page.evaluate(() => {
        const root = document.scrollingElement;
        return root === null ? Number.NaN : root.scrollWidth - root.clientWidth;
      }),
    ).toBe(0);
    expect((box?.x ?? Number.NaN) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  });
});
