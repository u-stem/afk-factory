/**
 * 一覧と履歴のフィルターを、キーボードと、スマホの幅の面で確かめる。
 *
 * 条件は URL に残り、一覧は区切りを保ったまま絞られ、履歴へも引き継がれる。
 * 決まりの SSOT は docs/ui/list.md の「フィルター」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Locator, Page } from "@playwright/test";

import { openScreen } from "./screen";

const BUG = "注文の確認メールの宛先が、空になる誤りを直す";
const FEATURE = "カートの合計に、クーポンの割引を反映する";

const button = (page: Page) =>
  page.getByRole("button", { name: /^フィルター/ });
const conditions = (page: Page) =>
  page.getByRole("group", { name: "絞り込みの条件" });
const row = (page: Page, name: string) =>
  page.getByRole("main").getByRole("link", { name });

// メニューの項目へ、文字を打って移る。並びが変わっても、打つ数を直さずに済む。
async function enterSubmenu(page: Page, item: Locator): Promise<void> {
  await item.focus();
  await page.keyboard.press("ArrowRight");
}

test("choosing a kind narrows the history, and taking it off brings the rest back", async ({
  page,
}) => {
  await openScreen(page, "/history", "履歴");
  await expect(row(page, FEATURE)).toBeVisible();

  await button(page).press("Enter");
  await enterSubmenu(page, page.getByRole("menuitem", { name: "種別" }));
  await page.getByRole("menuitemcheckbox", { name: "不具合" }).press("Enter");

  // 続けて選べるよう、メニューは開いたままにする。
  await expect(
    page.getByRole("menuitemcheckbox", { name: "不具合" }),
  ).toBeChecked();

  await page.keyboard.press("Escape");
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveText("フィルター: 絞り込み中");
  await expect(row(page, BUG)).toBeVisible();
  await expect(row(page, FEATURE)).toBeHidden();

  await page.reload();
  await expect(row(page, BUG)).toBeVisible();
  await expect(row(page, FEATURE)).toBeHidden();
  await conditions(page)
    .getByRole("button", { name: "種別 不具合 を外す" })
    .press("Enter");
  await expect(row(page, FEATURE)).toBeVisible();
  await expect(page).toHaveURL(/\/history$/);
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveText("フィルター: 作業");
});

test("a condition opens its own choices, and another way round of a yes or no", async ({
  page,
}) => {
  const filter = JSON.stringify([{ field: "issue", is: true }]);
  await openScreen(
    page,
    `/history?filter=${encodeURIComponent(filter)}`,
    "履歴",
  );

  await conditions(page)
    .getByRole("button", { name: "元の Issue がある", exact: true })
    .press("Enter");
  await page
    .getByRole("menuitemradio", { name: "元の Issue がない" })
    .press("Enter");

  await expect(
    conditions(page).getByRole("button", {
      name: "元の Issue がない",
      exact: true,
    }),
  ).toBeFocused();
  await conditions(page).getByRole("button", { name: "クリア" }).press("Enter");
  await expect(conditions(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();
});

test("words of the title are typed in a dialog that gives the focus back", async ({
  page,
}) => {
  await openScreen(page, "/history", "履歴");

  await button(page).press("Enter");
  await enterSubmenu(page, page.getByRole("menuitem", { name: "その他" }));
  await page.getByRole("menuitem", { name: "タイトル" }).press("Enter");
  const field = page.getByRole("textbox", { name: "タイトルに含む言葉" });
  await expect(field).toBeFocused();
  await field.fill("クーポン");
  await field.press("Enter");

  await expect(row(page, BUG)).toBeHidden();
  await expect(row(page, FEATURE)).toBeVisible();
  await expect(button(page)).toBeFocused();
});

test("the list keeps its sections, and its filter goes on to the history", async ({
  page,
}) => {
  const filter = JSON.stringify([{ field: "kind", values: ["bug"] }]);
  await openScreen(page, `/?filter=${encodeURIComponent(filter)}`, "タスク");

  await expect(page.getByRole("region", { name: /^要対応/ })).toBeVisible();
  await expect(row(page, "商品の一覧に、在庫の数を出す")).toHaveCount(0);

  await page.getByRole("link", { name: "履歴を見る" }).press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "履歴" }),
  ).toBeFocused();
  await expect(row(page, BUG)).toBeVisible();
  await expect(row(page, FEATURE)).toHaveCount(0);
  await expect(conditions(page).getByRole("button")).toContainText([
    "レビューと監査を除く",
    "",
    "種別不具合",
    "",
    "条件",
    "クリア",
  ]);
});

test("the list says that nothing matches", async ({ page }) => {
  const filter = JSON.stringify([{ field: "title", text: "どこにもない題" }]);
  await openScreen(page, `/?filter=${encodeURIComponent(filter)}`, "タスク");

  await expect(page.getByText("条件に合うタスクはありません。")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a sheet leads to the choices and back", async ({ page }) => {
    await openScreen(page, "/history", "履歴");

    await button(page).click();
    const root = page.getByRole("dialog", { name: "絞り込む" });
    await root.getByRole("button", { name: "種別" }).click();
    const kinds = page.getByRole("dialog", { name: "種別" });
    await kinds.getByRole("checkbox", { name: "不具合" }).click();
    await expect(kinds.getByRole("checkbox", { name: "不具合" })).toBeChecked();
    await kinds.getByRole("button", { name: "戻る" }).click();
    await expect(
      root.getByRole("button", { name: "種別 不具合" }),
    ).toBeVisible();
    await root.getByRole("button", { name: "閉じる" }).click();

    await expect(row(page, FEATURE)).toHaveCount(0);
    await expect(row(page, BUG)).toBeVisible();
    await expect(button(page)).toBeFocused();
  });

  test("a condition opens the sheet at its own page", async ({ page }) => {
    const filter = JSON.stringify([{ field: "finished", within: 7 }]);
    await openScreen(
      page,
      `/history?filter=${encodeURIComponent(filter)}`,
      "履歴",
    );

    await conditions(page)
      .getByRole("button", { name: "終了日 7日以内", exact: true })
      .click();
    const sheet = page.getByRole("dialog", { name: "終了日" });
    await expect(sheet.getByRole("radio", { name: "7日以内" })).toBeChecked();
    // 直接開いた段からは、戻る先がない。
    await expect(sheet.getByRole("button", { name: "戻る" })).toHaveCount(0);
    await sheet.getByRole("radio", { name: "90日以内" }).click();

    await expect(sheet).toHaveCount(0);
    await expect(
      conditions(page).getByRole("button", {
        name: "終了日 90日以内",
        exact: true,
      }),
    ).toBeVisible();
  });
});
