/**
 * 説明のタブの図解を確かめる。
 *
 * 長い説明の前に図解が出て、全文はキーボードで開けること、図解が後から届いても、読んでいる全文が動かないことを見る。
 * サーバーの状態は変えないので、読み出しの応答だけを差し替える。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";
import { DESCRIBED_TITLE } from "@tools/showcase/item-overview";

import { openScreen } from "./screen";

const DETAIL = /\/api\/work-items\/[^/]+$/;

// 全文にだけある見出しと、図解にだけある見出し。
const fullText = (page: Page) =>
  page.getByRole("heading", { name: "受け入れ条件" });
const picture = (page: Page) =>
  page.getByRole("heading", { name: "取り消しの流れ" });

const openItem = (page: Page) =>
  openScreen(page, showcasePath("/items/:described"), DESCRIBED_TITLE);

test("the picture comes first, and the full text opens with Enter", async ({
  page,
}) => {
  await openItem(page);
  await expect(picture(page)).toBeVisible();
  await expect(fullText(page)).toBeHidden();

  await page.getByRole("button", { name: "説明の全文" }).press("Enter");

  await expect(fullText(page)).toBeVisible();
});

test("a picture that arrives later waits until the tab is opened again", async ({
  page,
}) => {
  await page.route(DETAIL, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), overview: null },
    });
  });
  await openItem(page);
  await expect(fullText(page)).toBeVisible();
  await page.unroute(DETAIL);

  // 1回目は、差し替えをやめる前に始まった読み出しかもしれない。
  await page.waitForResponse(DETAIL);
  await page.waitForResponse(DETAIL);
  await expect(fullText(page)).toBeVisible();
  await expect(picture(page)).toHaveCount(0);

  await page.getByRole("link", { name: "状況", exact: true }).click();
  await page.getByRole("link", { name: "説明", exact: true }).click();
  await expect(picture(page)).toBeVisible();
});
