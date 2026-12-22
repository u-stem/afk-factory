/**
 * 一覧のタブを移る操作と、終了のタブに並べるものを選ぶ操作を、キーボードで確かめる。
 *
 * 決まりの SSOT は docs/ui/principles.md の「タブ」と、docs/ui/list.md の「終了のタブ」にある。
 */

import { expect, test } from "@e2e/fixtures";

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
