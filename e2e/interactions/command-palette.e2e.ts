/**
 * コマンドパレット(Ctrl+K)の、キーボードの操作を確かめる。
 *
 * 画面を移るだけで、状態は変えない。決まりの SSOT は docs/ui/sidebar.md の「コマンドパレット」にある。
 * テストのブラウザは、Windows の Chrome を名乗るので、修飾キーは Ctrl である。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test.beforeEach(async ({ page }) => {
  await openScreen(page, "/", "タスク");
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
    .getByRole("link", { name: "点検" });
  await link.focus();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(palette).toBeHidden();
  await expect(link).toBeFocused();
});

test("the theme and the accent in use are told in words, not only by an icon", async ({
  page,
}) => {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });

  for (const group of ["テーマ", "アクセント色"]) {
    await expect(
      palette
        .getByRole("group", { name: group })
        .getByRole("option", { name: "（選択中）" }),
    ).toHaveCount(1);
  }
});

// 見本(`tools/showcase/`)の、完了したタスクと、着手待ちのタスクの題。
const FINISHED_TITLE = "商品の詳細に、レビューの件数を出す";
const WAITING_TITLE =
  "パスワードを忘れたときに、メールで届くリンクから新しいパスワードを決められるようにする";

test("a finished item is found by its number and opened with Enter", async ({
  page,
}) => {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  const input = palette.getByRole("combobox");
  const found = palette
    .getByRole("group", { name: "タスク" })
    .getByRole("option");
  // 番号は見本を足す順で決まるので、題で引いた行から読む。
  await input.fill(FINISHED_TITLE);
  await expect(found).toHaveCount(1);
  const number = /AFK-\d+/.exec((await found.textContent()) ?? "")?.[0] ?? "";

  await input.fill(number);
  await expect(found.first()).toContainText(FINISHED_TITLE);
  await expect(found.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");

  await expect(palette).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 1, name: FINISHED_TITLE }),
  ).toBeVisible();
});

test("an unfinished item is found by words of its title and opened with Enter", async ({
  page,
}) => {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });

  await palette.getByRole("combobox").fill("パスワード リンク");
  await expect(
    palette.getByRole("option", { name: new RegExp(WAITING_TITLE) }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/items\//);
  await expect(palette).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 1, name: WAITING_TITLE }),
  ).toBeVisible();
});
