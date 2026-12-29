/**
 * 統計の「概要」のタブで、要点から詳しいタブへ移る操作と、狭い幅に収まることを確かめる。
 *
 * 決まりの SSOT は docs/ui/stats.md の「概要のタブ」にある。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test.use({ viewport: { width: 375, height: 812 } });

test("a summary of the overview leads to the top of its tab in the same period", async ({
  page,
}) => {
  await openScreen(page, "/stats?period=7d", "統計");
  await expect(page).toHaveURL(/\/stats\/overview\?period=7d$/);

  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement;
    return root === null ? Number.NaN : root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBe(0);

  await page.getByRole("link", { name: "費用を詳しく見る" }).click();

  await expect(page).toHaveURL(/\/stats\/costs\?period=7d$/);
  await expect(
    page
      .getByRole("navigation", { name: "表示" })
      .getByRole("link", { name: "費用" }),
  ).toBeFocused();
  await expect(
    page.getByRole("heading", { level: 1, name: "統計" }),
  ).toBeInViewport();
});

test("the total cost is charted when it is chosen", async ({ page }) => {
  await openScreen(page, "/stats/overview", "統計");

  await page.getByRole("radio", { name: /^費用の合計 \$/ }).click();

  await expect(
    page.getByRole("table", { name: "区切りごとの費用の合計" }),
  ).toBeAttached();
});
