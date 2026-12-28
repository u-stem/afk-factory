/**
 * 条件に名前を付けて保存し、選び直し、上書きし、名前を変え、消して戻すことを確かめる。
 *
 * 見本のサーバーはほかのテストと共有するので、名前はテストごとに変え、終わりに消す。
 * 決まりの SSOT は docs/ui/list.md の「保存したフィルター」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const BUGS = JSON.stringify([{ field: "kind", values: ["bug"] }]);
const BUGS_IN_HISTORY = `/history?filter=${encodeURIComponent(BUGS)}`;

const button = (page: Page) =>
  page.getByRole("button", { name: /^フィルター/ });
const conditions = (page: Page) =>
  page.getByRole("group", { name: "絞り込みの条件" });

let name = "";
test.beforeEach(() => {
  name = `不具合 ${crypto.randomUUID().slice(0, 8)}`;
});

// メニューの「…」から消す。
async function deleteFromMenu(page: Page, target: string): Promise<void> {
  await button(page).press("Enter");
  await page
    .getByRole("menuitem", { name: `「${target}」の操作` })
    .press("ArrowRight");
  await page.getByRole("menuitem", { name: "削除" }).press("Enter");
}

// トーストは、長い名前を切った文と、読み上げの全文を持つ。
async function expectDeleted(page: Page, target: string): Promise<void> {
  await expect(
    page.getByText(`「${target}」を削除しました`).first(),
  ).toBeVisible();
}

async function save(page: Page, as: string): Promise<void> {
  const field = page.getByRole("textbox", { name: "名前" });
  await expect(field).toBeVisible();
  await field.fill(as);
  await field.press("Enter");
}

test("conditions are saved under a name, chosen again, and overwritten", async ({
  page,
}) => {
  await openScreen(page, BUGS_IN_HISTORY, "履歴");
  await conditions(page)
    .getByRole("button", { name: "保存", exact: true })
    .press("Enter");
  await save(page, name);
  await expect(button(page)).toHaveText(`フィルター: ${name}`);
  // 保存したままの条件には、保存する操作を出さない。
  await expect(
    conditions(page).getByRole("button", { name: /保存/ }),
  ).toHaveCount(0);

  await button(page).press("Enter");
  await page.getByRole("menuitemradio", { name: "すべて" }).press("Enter");
  await expect(conditions(page)).toHaveCount(0);
  await button(page).press("Enter");
  await page.getByRole("menuitemradio", { name }).press("Enter");
  await expect(
    conditions(page).getByRole("button", { name: "種別 不具合", exact: true }),
  ).toBeVisible();

  await conditions(page)
    .getByRole("button", { name: "種別 不具合", exact: true })
    .press("Enter");
  await page.getByRole("menuitemcheckbox", { name: "改善" }).press("Enter");
  await page.keyboard.press("Escape");
  await expect(button(page)).toHaveText("フィルター: 絞り込み中");
  await expect(
    conditions(page).getByRole("button", { name: "別名で保存" }),
  ).toBeVisible();
  await conditions(page)
    .getByRole("button", { name: "上書き保存" })
    .press("Enter");
  await expect(button(page)).toHaveText(`フィルター: ${name}`);

  await page.reload();
  await expect(button(page)).toHaveText(`フィルター: ${name}`);
  await deleteFromMenu(page, name);
  await expect(button(page)).toHaveText("フィルター: 絞り込み中");
});

test("a saved filter is renamed, and comes back after it was deleted", async ({
  page,
}) => {
  const renamed = `${name} 改`;
  await openScreen(page, BUGS_IN_HISTORY, "履歴");
  await conditions(page)
    .getByRole("button", { name: "保存", exact: true })
    .press("Enter");
  await save(page, name);
  await expect(button(page)).toHaveText(`フィルター: ${name}`);

  await button(page).press("Enter");
  await page
    .getByRole("menuitem", { name: `「${name}」の操作` })
    .press("ArrowRight");
  await page.getByRole("menuitem", { name: "名前を変更" }).press("Enter");
  await expect(page.getByRole("textbox", { name: "名前" })).toHaveValue(name);
  await save(page, renamed);
  await expect(button(page)).toHaveText(`フィルター: ${renamed}`);
  await expect(button(page)).toBeFocused();

  await deleteFromMenu(page, renamed);
  await expectDeleted(page, renamed);
  await page.getByRole("button", { name: "元に戻す" }).press("Enter");
  await button(page).press("Enter");
  await expect(
    page.getByRole("menuitemradio", { name: renamed }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await deleteFromMenu(page, renamed);
  await expectDeleted(page, renamed);
});

test.describe("when the name is taken", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /409/, url: /\/api\/saved-filters$/ }],
    },
  });

  test("the dialog says so and keeps what was typed", async ({ page }) => {
    await openScreen(page, BUGS_IN_HISTORY, "履歴");
    const add = conditions(page).getByRole("button", {
      name: "保存",
      exact: true,
    });
    await add.press("Enter");
    await save(page, name);
    await expect(button(page)).toHaveText(`フィルター: ${name}`);

    await openScreen(page, BUGS_IN_HISTORY, "履歴");
    await add.press("Enter");
    await save(page, name);
    const field = page.getByRole("textbox", { name: "名前" });
    await expect(field).toHaveAccessibleDescription(
      "同じ名前のフィルターがあります。",
    );
    await expect(field).toHaveValue(name);
    await expect(field).toBeFocused();

    await page.getByRole("button", { name: "キャンセル" }).press("Enter");
    await expect(add).toBeFocused();
    await deleteFromMenu(page, name);
    await expectDeleted(page, name);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the sheet saves the conditions, and deletes them again", async ({
    page,
  }) => {
    await openScreen(page, BUGS_IN_HISTORY, "履歴");
    await conditions(page)
      .getByRole("button", { name: "保存", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "フィルターを保存" }),
    ).toBeVisible();
    await save(page, name);
    await expect(button(page)).toHaveText(`フィルター: ${name}`);

    await button(page).click();
    const root = page.getByRole("dialog", { name: "絞り込む" });
    await expect(root.getByRole("radio", { name })).toBeChecked();
    await root.getByRole("button", { name: `「${name}」の操作` }).click();
    await page
      .getByRole("dialog", { name })
      .getByRole("button", { name: "削除" })
      .click();
    await expectDeleted(page, name);
    await expect(button(page)).toHaveText("フィルター: 絞り込み中");
  });
});
