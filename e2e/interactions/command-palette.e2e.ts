/**
 * コマンドパレット(Ctrl+K)の、キーボードの操作を確かめる。
 *
 * 画面を移るだけで、状態は変えない。決まりの SSOT は docs/ui/sidebar.md の「コマンドパレット」にある。
 * テストのブラウザは、Windows の Chrome を名乗るので、修飾キーは Ctrl である。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test.beforeEach(async ({ page }) => {
  await openScreen(page, "/attention", "作業項目");
});

test("typing filters the palette and Enter moves to the screen", async ({
  page,
}) => {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await expect(palette.getByRole("combobox")).toBeFocused();

  await palette.getByRole("combobox").fill("統計");
  await expect(palette.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/stats(\/|$)/);
  await expect(palette).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 1, name: "統計" }),
  ).toBeVisible();
});

test("Escape closes the palette and returns focus to the previous element", async ({
  page,
}) => {
  const link = page
    .getByRole("navigation", { name: "メイン" })
    .getByRole("link", { name: "改善案" });
  await link.focus();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(palette).toBeHidden();
  await expect(link).toBeFocused();
});
