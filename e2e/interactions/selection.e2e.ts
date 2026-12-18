/**
 * 選ぶ部品(テーマの選択、改善案の扱いの選択欄)を、キーボードで確かめる。
 *
 * テーマはこのブラウザだけの設定で、サーバーに送らない。
 * 扱いの選択欄は、開いて閉じるだけで、値は変えない。送ると、共有のサーバーの状態が変わるため。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test("the theme is chosen with arrow keys and Space, and is kept after a reload", async ({
  page,
}) => {
  await openScreen(page, "/settings", "設定");
  const themes = page.getByRole("radiogroup", { name: "テーマ" });
  const dark = themes.getByRole("radio", { name: "ダーク" });

  // 矢印のキーはフォーカスだけを動かし、Space で選ぶ。矢印で選ぶと、動かしただけで画面の色が替わるため。
  await themes.getByRole("radio", { name: "自動" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(dark).toBeFocused();
  await expect(dark).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(dark).toBeChecked();
  await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);

  await page.reload();
  await expect(
    page
      .getByRole("radiogroup", { name: "テーマ" })
      .getByRole("radio", { name: "ダーク" }),
  ).toBeChecked();
  await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
});

test("a select opens with Enter, lists its options and Escape keeps the value and focus", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "改善案");
  const select = page.getByRole("combobox", { name: "案 #1 の扱い" });
  await expect(select).toHaveText("未決");

  await select.press("Enter");
  await expect(page.getByRole("option")).toHaveText([
    "未決",
    "対応する",
    "見送る",
  ]);
  await page.keyboard.press("Escape");

  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(select).toBeFocused();
  await expect(select).toHaveText("未決");
});
