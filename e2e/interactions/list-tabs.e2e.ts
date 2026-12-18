/**
 * 一覧のタブを、キーボードで移る操作を確かめる。
 *
 * 決まりの SSOT は docs/ui/principles.md の「タブ」にある。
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
