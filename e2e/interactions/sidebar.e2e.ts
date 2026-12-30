/**
 * サイドバーの開閉を、ボタンと Ctrl+B で確かめる。フッターの並びも確かめる。
 *
 * 決まりの SSOT は docs/ui/sidebar.md の「サイドバーの開閉」と「サイドバーのフッター」にある。
 * 広い幅だけを確かめる。スマホの幅の引き出しは、確かめない。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test("the toggle collapses the sidebar and Ctrl+B opens it, handing focus over each time", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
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

test("the footer holds what is used at the desk, then the screens about the factory", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");

  const footer = page.locator('[data-sidebar="footer"]');
  await expect(footer.locator("a, button")).toHaveText([
    "離席する",
    "自動進行",
    "ドキュメント",
    "設定",
  ]);
});
