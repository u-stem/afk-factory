/**
 * レビューの項目が持つタブと、項目の URL を開いたときに着くタブを確かめる。
 *
 * 決まりの SSOT は docs/ui/detail.md の「詳細の実行の情報」と「レビュー結果のタブ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test("the URL of a review whose result can be read opens the result, and there is no description", async ({
  page,
}) => {
  const path = showcasePath("/items/:review-result");
  await openScreen(page, path, /のレビュー$/);

  await expect(page).toHaveURL(new RegExp(`${path}/result$`));
  await expect(
    page.getByRole("navigation", { name: "作業項目" }).getByRole("link"),
  ).toHaveText(["レビュー結果", "状況", "作業ログ"]);
});

test("the URL of a review without a result opens the runs", async ({
  page,
}) => {
  const path = showcasePath("/items/:review-pending");
  await openScreen(page, path, /のレビュー$/);

  await expect(page).toHaveURL(new RegExp(`${path}/runs$`));
});

test("a review opened from the list goes back to the list", async ({
  page,
}) => {
  await openScreen(page, "/auto", "作業項目");
  // 結果がまだないレビュー(見本の `:review-pending`)。
  const name = "acme/store-web#76 のレビュー";
  const row = page.getByRole("link", { name: new RegExp(name) });
  await row.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name })).toBeFocused();
  await expect(page).toHaveURL(/\/runs$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/auto$/);
  await expect(row).toBeFocused();
});
