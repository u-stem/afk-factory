/**
 * 統計の「失敗」のタブで、数字を選ぶ操作と、狭い幅に収まることを確かめる。
 *
 * 内部エラーの急増の知らせから、このタブを開くことも確かめる。
 * 止まった理由の行から、止まったタスクへ進み、戻ることも確かめる。
 *
 * 決まりの SSOT は docs/ui/stats.md の「失敗のタブ」と「大きな数字」にある。
 * 狭い幅では、4つのタブが1行に並ぶ。収まるかは、字の幅で決まるので、本物の画面でしか確かめられない。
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
    tiles.getByRole("radio", { name: /^止まった実行/ }),
  ).toBeChecked();

  // 矢印のキーは、フォーカスを動かし、動いた先を選ぶ。
  await tiles.getByRole("radio", { name: /^止まった実行/ }).focus();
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

test("a reason leads to its tasks and stays open after coming back", async ({
  page,
}) => {
  await openScreen(page, "/stats/failures", "統計");
  const reason = page.getByRole("button", { name: /^変更は不要でした/ });
  await expect(reason).toHaveAttribute("aria-expanded", "false");

  await reason.press("Enter");
  await expect(reason).toHaveAttribute("aria-expanded", "true");
  const task = page
    .getByRole("listitem")
    .filter({ has: reason })
    .getByRole("link")
    .first();
  const path = await task.getAttribute("href");

  await task.press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(page.getByText(/^変更不要として完了にしました/)).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/stats\/failures$/);
  await expect(reason).toHaveAttribute("aria-expanded", "true");
  await expect(task).toBeFocused();

  await reason.press("Enter");
  await expect(task).toHaveCount(0);
});

test("coming back lands on the row that was pressed, not on the same task under another reason", async ({
  page,
}) => {
  // 変更不要だったタスクが、前に、検証が通らずにも止まっていた形にする。
  await page.route("**/api/metrics?*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const [twice] = body.stopReasons.items.filter(
      (item: { reason: string }) => item.reason === "change_unneeded",
    );
    body.stopReasons.items.push({ ...twice, reason: "checks_failed" });
    await route.fulfill({ response, json: body });
  });
  await openScreen(page, "/stats/failures", "統計");
  const linkUnder = async (reason: RegExp) => {
    const button = page.getByRole("button", { name: reason });
    await button.press("Enter");
    const row = page.getByRole("listitem").filter({ has: button });
    return { row, links: row.getByRole("link") };
  };
  const upper = await linkUnder(/^検証が通りませんでした/);
  const lower = await linkUnder(/^変更は不要でした/);
  const path = (await lower.links.first().getAttribute("href")) ?? "";
  await expect(upper.row.locator(`a[href="${path}"]`)).toHaveCount(1);

  await lower.links.first().press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === path);
  await page.goBack();
  await expect(lower.links.first()).toBeFocused();
});

test("a surge of internal errors leads to the failures of the stats", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const link = page.getByRole("link", { name: "内訳を開く" });

  await link.press("Enter");
  await expect(page).toHaveURL(/\/stats\/failures$/);

  // 開いている画面へのリンクは出さない。文は、上の1行と、タブの先頭の2か所に残る。
  await expect(link).toHaveCount(0);
  await expect(page.getByText("内部エラーが急に増えています")).toHaveCount(2);
  await expect(page.getByText(/から増えています。$/)).toBeVisible();
});
