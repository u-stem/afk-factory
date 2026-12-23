/**
 * 一覧のタブを移る操作と、終了のタブに並べるものを選ぶ操作を、キーボードで確かめる。
 * 終了のタブの、残った元の Issue の点と区切りが、プロダクトで絞られることと、読めなくても一覧を隠さないことも確かめる。
 *
 * 決まりの SSOT は docs/ui/principles.md の「タブ」と、docs/ui/list.md の「終了のタブ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";
import { LEFTOVER_ISSUE_ITEMS } from "@tools/showcase/seed";

import { openScreen } from "./screen";

test("Enter on a tab moves the screen and keeps focus on the chosen tab, also after going back", async ({
  page,
}) => {
  await openScreen(page, "/attention", "作業項目");
  const tabs = page.getByRole("navigation", { name: "表示" });
  const auto = tabs.getByRole("link", { name: /^自動/ });
  const attention = tabs.getByRole("link", { name: /^要対応/ });

  await auto.press("Enter");
  await expect(page).toHaveURL(/\/auto$/);
  await expect(auto).toHaveAttribute("aria-current", "page");
  await expect(auto).toBeFocused();

  await page.goBack();
  await expect(page).toHaveURL(/\/attention$/);
  await expect(attention).toBeFocused();
});

test("the select of the finished tab lists only reviews without adding history", async ({
  page,
}) => {
  await openScreen(page, "/attention", "作業項目");
  await page
    .getByRole("navigation", { name: "表示" })
    .getByRole("link", { name: /^終了/ })
    .press("Enter");
  const select = page.getByRole("combobox", { name: "並べる項目" });
  const review = page.getByRole("link", { name: /store-web#77 のレビュー/ });
  await expect(select).toHaveText("作業");
  await expect(review).toBeHidden();

  await select.press("Enter");
  await page.getByRole("option", { name: "レビュー" }).press("Enter");
  await expect(page).toHaveURL(/\/done\?show=reviews$/);
  await expect(review).toBeVisible();
  await expect(select).toHaveText("レビュー");
  await expect(select).toBeFocused();

  await select.press("Enter");
  await page.getByRole("option", { name: "作業" }).press("Enter");
  await expect(page).toHaveURL(/\/done$/);
  await expect(review).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(/\/attention$/);
});

test("the select of the finished tab stays clear of the tabs on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, "/done", "作業項目");
  const lastTab = await page
    .getByRole("navigation", { name: "表示" })
    .getByRole("link", { name: /^終了/ })
    .boundingBox();
  const select = await page
    .getByRole("combobox", { name: "並べる項目" })
    .boundingBox();

  expect(select?.x).toBeGreaterThanOrEqual(
    (lastTab?.x ?? Number.NaN) + (lastTab?.width ?? Number.NaN),
  );
});

function finishedTab(page: Page) {
  return page
    .getByRole("navigation", { name: "表示" })
    .getByRole("link", { name: /^終了/ });
}

function leftoverSection(page: Page) {
  return page.getByRole("region", { name: "元の Issue の確認" });
}

const LEFTOVER_MARK = /元の Issue の確認があります/;

test("the page of a product tells only about the issues left open in that product", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/products/:store/done"), "ストア");
  await expect(finishedTab(page)).toHaveAccessibleName(LEFTOVER_MARK);
  await expect(leftoverSection(page)).toBeVisible();

  await openScreen(page, showcasePath("/products/:blog/done"), "ブログ");
  await expect(finishedTab(page)).toBeVisible();
  await expect(finishedTab(page)).not.toHaveAccessibleName(LEFTOVER_MARK);
  await expect(leftoverSection(page)).toHaveCount(0);
});

test.describe("when the issues left open cannot be read", () => {
  const LEFTOVER_API = /\/api\/work-items\/leftover-issues$/;
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: LEFTOVER_API }] },
  });

  test("the finished tab still lists the finished items", async ({ page }) => {
    await page.route(LEFTOVER_API, (route) => route.abort());
    const failed = page.waitForEvent("requestfailed", (request) =>
      LEFTOVER_API.test(request.url()),
    );

    await openScreen(page, "/done", "作業項目");

    await failed;
    await expect(
      page.getByRole("link", { name: LEFTOVER_ISSUE_ITEMS.open.issue.title }),
    ).toBeVisible();
    await expect(leftoverSection(page)).toHaveCount(0);
  });
});
