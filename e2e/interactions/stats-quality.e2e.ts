/**
 * 統計の「品質」のタブで、変更の分け方を選ぶ操作と、提案の一覧への行き来と、狭い幅に収まることを確かめる。
 *
 * 決まりの SSOT は docs/ui/stats.md の「品質のタブ」にある。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

const CHANGES = "どんな変更で問題が出たか";

test("the table of the changes follows the split that is chosen", async ({
  page,
}) => {
  await openScreen(page, "/stats/quality", "統計");
  const table = page.getByRole("table", { name: CHANGES });
  const split = page.getByRole("radiogroup", { name: CHANGES });
  await expect(
    table.getByRole("rowheader", { name: "50行未満" }),
  ).toBeVisible();

  await split.getByRole("radio", { name: "注意が必要な変更" }).click();

  await expect(table.getByRole("rowheader", { name: "あり" })).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "MUST のあるレビュー" }),
  ).toHaveCount(0);

  // 矢印のキーは、フォーカスを動かし、動いた先を選ぶ。
  await page.keyboard.down("ArrowRight");
  await expect(
    table.getByRole("rowheader", { name: "MUST の指摘あり" }),
  ).toBeVisible();
  await page.keyboard.up("ArrowRight");
});

// 数字の答えを止めて、骨組みを必ず挟む。すぐに返ると、本文が残ったまま替わるので、選びが消えることに気づけない。
test("the split and the large number stay when the period changes slowly", async ({
  page,
}) => {
  await openScreen(page, "/stats/quality", "統計");
  const split = page.getByRole("radio", { name: "PR 前のレビュー" });
  const number = page.getByRole("radiogroup").first().getByRole("radio").last();
  await split.click();
  await number.click();
  const answer = Promise.withResolvers<undefined>();
  await page.route(
    (url) => url.pathname.startsWith("/api/metrics"),
    async (route) => {
      await answer.promise;
      await route.continue();
    },
  );

  await page.getByRole("combobox", { name: "期間" }).click();
  await page.getByRole("option", { name: "直近7日" }).click();
  await expect(
    page.getByRole("progressbar", { name: "読み込み中" }),
  ).toBeVisible();
  answer.resolve(undefined);

  await expect(page).toHaveURL(/\/stats\/quality\?period=7d$/);
  await expect(split).toBeChecked();
  await expect(number).toBeChecked();
});

test("the split goes back to the first one when the tab changes", async ({
  page,
}) => {
  await openScreen(page, "/stats/quality", "統計");
  await page.getByRole("radio", { name: "PR 前のレビュー" }).click();

  await page.getByRole("link", { name: "概要", exact: true }).click();
  await page.getByRole("link", { name: "品質", exact: true }).click();

  await expect(page.getByRole("radio", { name: "変更の大きさ" })).toBeChecked();
});

test("the proposals open from what was missed, and going back returns to the link", async ({
  page,
}) => {
  await openScreen(page, "/stats/quality", "統計");
  const proposals = page.getByRole("link", { name: "監査の提案を見る" });
  await proposals.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "提案" }),
  ).toBeFocused();
  await expect(
    page
      .getByRole("navigation", { name: "メイン" })
      .getByRole("link", { name: "統計" }),
  ).toHaveAttribute("aria-current", "page");

  await page.getByRole("link", { name: "統計に戻る" }).click();

  await expect(proposals).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("only the table of the changes scrolls sideways", async ({ page }) => {
    await openScreen(page, "/stats/quality", "統計");
    const wide = page.getByRole("region", { name: CHANGES }).filter({
      has: page.locator("caption"),
    });

    await expect(wide.last()).toHaveAttribute("tabindex", "0");
    const overflow = await page.evaluate(() => {
      const root = document.scrollingElement;
      return root === null ? Number.NaN : root.scrollWidth - root.clientWidth;
    });
    expect(overflow).toBe(0);
  });
});
