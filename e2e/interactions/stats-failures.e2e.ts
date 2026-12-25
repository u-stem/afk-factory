/**
 * 統計の「失敗」のタブで、数字を選ぶ操作と、狭い幅に収まることを確かめる。
 *
 * 決まりの SSOT は docs/ui/stats.md の「失敗のタブ」と「大きな数字」にある。
 * 狭い幅では、6つのタブが1行に並ぶ。収まるかは、字の幅で決まるので、本物の画面でしか確かめられない。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test("the failures of the stats are reached and chosen with the keyboard on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openScreen(page, "/stats", "統計");
  const tab = page
    .getByRole("navigation", { name: "表示" })
    .getByRole("link", { name: "失敗" });

  await tab.press("Enter");
  await expect(page).toHaveURL(/\/stats\/failures$/);
  await expect(tab).toBeFocused();
  await expect(tab).toBeInViewport({ ratio: 1 });

  const tiles = page.getByRole("radiogroup", { name: "推移に出す数字" });
  const errors = tiles.getByRole("radio", { name: /^内部エラー/ });
  await expect(
    tiles.getByRole("radio", { name: /^作業の失敗か停止/ }),
  ).toBeChecked();

  // 矢印のキーは、フォーカスを動かし、動いた先を選ぶ。
  await tiles.getByRole("radio", { name: /^作業の失敗か停止/ }).focus();
  await page.keyboard.down("ArrowRight");
  await expect(errors).toBeChecked();
  await page.keyboard.up("ArrowRight");
  await expect(errors).toBeFocused();
  await expect(
    page.getByRole("table").getByText("記録なし").first(),
  ).toBeAttached();

  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement;
    return root === null ? Number.NaN : root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBe(0);
});
