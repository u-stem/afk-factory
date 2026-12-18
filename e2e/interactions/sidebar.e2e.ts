/**
 * サイドバーの開閉を、ボタンと Ctrl+B で確かめる。
 *
 * 決まりの SSOT は docs/ui/sidebar.md の「サイドバーの開閉」にある。
 * 広い幅だけを確かめる。スマホの幅の引き出しは、確かめない。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test("the toggle collapses the sidebar and Ctrl+B opens it, handing focus over each time", async ({
  page,
}) => {
  await openScreen(page, "/attention", "作業項目");
  const close = page.getByRole("button", { name: "サイドバーを閉じる" });
  const open = page.getByRole("button", { name: "サイドバーを開く" });
  await expect(close).toHaveAttribute("aria-expanded", "true");

  await close.press("Enter");
  await expect(open).toBeVisible();
  await expect(open).toBeFocused();

  await page.keyboard.press("Control+b");
  await expect(close).toBeVisible();
  await expect(close).toBeFocused();
});
