/**
 * 開閉する部品(改善案の「根拠」、作業ログの起動の区切りと道具の行)を、キーボードで確かめる。
 *
 * 確かめるのは、`aria-expanded` の切り替えと、中身が現れて消えることである。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import { LONG_COMMAND_DESCRIPTION } from "@tools/fakes/work-log-fixtures";

import { openScreen } from "./screen";

test("the evidence of a proposal opens with Enter and closes with Space", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "改善案");
  const toggle = page.getByRole("button", { name: "根拠" }).first();
  const evidence = page.getByRole("list", { name: /の根拠$/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(evidence).toBeVisible();

  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(evidence).toBeHidden();
});

test("the evidence of every proposal sits right under its title, whatever the actions beside it", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "改善案");
  const toggles = page.getByRole("button", { name: "根拠" });
  // `evaluateAll` は待たないので、行が描かれるのを先に待つ。
  await toggles.first().waitFor();
  // 行の上端から見出しまでの高さ。右の操作が1つの行と、2つ以上の行が、見本に混ざっている。
  const offsets = await toggles.evaluateAll((buttons) =>
    buttons.map((button) => {
      const row = button.closest("li");
      return row === null
        ? Number.NaN
        : button.getBoundingClientRect().top - row.getBoundingClientRect().top;
    }),
  );

  // 先頭の行だけは上の線(1px)がない。
  // 画面が現れる動きの途中で測ると、座標の丸めで、差が1をわずかに超えることがある。
  expect(Math.max(...offsets) - Math.min(...offsets)).toBeLessThan(1.01);
});

test("a launch of the work log opens with Enter and closes with Space", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:review/log"),
    "商品の一覧に、在庫の数を出す",
  );
  const toggle = page.getByRole("button", { name: /^起動 / }).first();
  const lines = page.getByRole("list", { name: /^起動 / }).first();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(lines).toBeVisible();

  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(lines).toBeHidden();
});

test("a command whose input is cut shows its whole description when opened", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:review/log"),
    "商品の一覧に、在庫の数を出す",
  );
  await page
    .getByRole("button", { name: /^起動 / })
    .first()
    .press("Enter");
  const row = page.getByRole("button", { name: LONG_COMMAND_DESCRIPTION });
  // 閉じた行の説明はボタンの中にあるので、段落は、開いた行の中の説明だけになる。
  const description = page
    .getByRole("paragraph")
    .filter({ hasText: LONG_COMMAND_DESCRIPTION });
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(description).toBeHidden();

  await row.press("Enter");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(description).toBeVisible();
});
