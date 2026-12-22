/**
 * 一覧のタブを移る操作と、終了のタブの入切を、キーボードで確かめる。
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

test("Space on the switch of the finished tab shows reviews and audits without adding history", async ({
  page,
}) => {
  await openScreen(page, "/attention", "作業項目");
  await page
    .getByRole("navigation", { name: "表示" })
    .getByRole("link", { name: /^終了/ })
    .press("Enter");
  const toggle = page.getByRole("switch", { name: "レビューと監査も表示" });
  const review = page.getByRole("link", { name: /store-web#77 のレビュー/ });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(review).toBeHidden();

  await toggle.press("Space");
  await expect(page).toHaveURL(/\/done\?reviewsAndAudits=true$/);
  await expect(review).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(toggle).toBeFocused();

  await toggle.press("Space");
  await expect(page).toHaveURL(/\/done$/);
  await expect(review).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(/\/attention$/);
});
