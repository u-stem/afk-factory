/**
 * スマホの幅の、確かめのダイアログ、書いて送るダイアログ、選択欄を確かめる。
 *
 * どれも送らず、サーバーの状態を変えないので、共有のサーバーで流せる。
 * 決まりの SSOT は docs/ui/principles.md の「ダイアログ」と「下から出る面」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { pullSheet } from "./bottom-sheet";
import { openScreen } from "./screen";

const PHONE = { width: 390, height: 844 };
// 指で押す目安の高さ(px)。
const FINGER = 44;

test.beforeEach(({ page }) => page.setViewportSize(PHONE));

async function boxOf(element: Locator) {
  const box = await element.boundingBox();
  if (box === null) throw new Error("the element is not shown");
  return box;
}

async function openProductRemoval(page: Page) {
  await openScreen(
    page,
    showcasePath("/products/:blog/settings"),
    "ブログの設定",
  );
  const remove = page.getByRole("button", { name: "削除", exact: true });
  await remove.click();
  const sheet = page.getByRole("alertdialog", {
    name: "「ブログ」を削除しますか？",
  });
  await expect(sheet).toBeVisible();
  return { remove, sheet };
}

async function openCloseDialog(page: Page) {
  await openScreen(page, showcasePath("/items/:review"), /./);
  await page.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitem", { name: "中止" }).click();
  const sheet = page.getByRole("alertdialog", {
    name: "PR を閉じて中止しますか",
  });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("a confirmation comes from the bottom, with the action above the way out", async ({
  page,
}) => {
  const { sheet } = await openProductRemoval(page);

  await expect(sheet).toHaveAccessibleDescription(/タスクが未定になります。/);
  // せり上がる動きが終わるのを待つ。
  await expect
    .poll(async () => {
      const { y, height } = await boxOf(sheet);
      return PHONE.height - y - height;
    })
    .toBeLessThan(16);
  const action = await boxOf(sheet.getByRole("button", { name: "削除する" }));
  const cancel = await boxOf(sheet.getByRole("button", { name: "キャンセル" }));
  expect(action.y).toBeLessThan(cancel.y);
  expect(Math.min(action.height, cancel.height)).toBeGreaterThanOrEqual(FINGER);
});

for (const [name, leave] of [
  [
    "the way out",
    (_page: Page, sheet: Locator) =>
      sheet.getByRole("button", { name: "キャンセル" }).press("Enter"),
  ],
  [
    "the close button",
    (_page: Page, sheet: Locator) =>
      sheet.getByRole("button", { name: "閉じる", exact: true }).click(),
  ],
  ["Escape", (page: Page) => page.keyboard.press("Escape")],
  ["a press outside", (page: Page) => page.mouse.click(195, 200)],
  [
    "a pull down",
    (page: Page, sheet: Locator) =>
      pullSheet(page, sheet, "「ブログ」を削除しますか？", 200),
  ],
] as const) {
  test(`${name} leaves a confirmation without doing it`, async ({ page }) => {
    const { remove, sheet } = await openProductRemoval(page);
    await expect
      .poll(async () => {
        const { y, height } = await boxOf(sheet);
        return PHONE.height - y - height;
      })
      .toBeLessThan(16);

    await leave(page, sheet);

    await expect(sheet).toHaveCount(0);
    await expect(remove).toBeFocused();
    await expect(
      page.getByRole("heading", { level: 1, name: "ブログの設定" }),
    ).toBeVisible();
  });
}

test("the reasons to close are rows for a finger, and the action waits for one", async ({
  page,
}) => {
  const sheet = await openCloseDialog(page);
  const reasons = sheet
    .getByRole("radiogroup", { name: "閉じる理由" })
    .getByRole("radio");
  const close = sheet.getByRole("button", { name: "閉じて中止する" });
  await expect(reasons).toHaveCount(5);
  await expect(close).toBeDisabled();
  for (const reason of await reasons.all()) {
    expect((await boxOf(reason)).height).toBeGreaterThanOrEqual(FINGER);
  }

  await reasons.nth(1).click();

  await expect(reasons.nth(1)).toBeChecked();
  await expect(close).toBeEnabled();
});

test("a sheet taller than the screen opens at its top", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });

  const sheet = await openCloseDialog(page);

  await expect(sheet.getByText("PR #")).toBeInViewport({ ratio: 1 });
});

test("a request is written on a screen of its own, and sent from the top", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), /./);
  await page.getByRole("button", { name: "修正依頼・質問" }).click();
  const dialog = page.getByRole("dialog", { name: "修正依頼・質問" });
  const field = dialog.getByRole("textbox", { name: "依頼の内容" });
  const send = dialog.getByRole("button", { name: "依頼する" });
  await expect(field).toBeFocused();
  await expect(send).toBeDisabled();

  await page.keyboard.type("在庫が0個なら「在庫なし」と出す");

  await expect(send).toBeEnabled();
  const { y, height } = await boxOf(send);
  expect(y + height).toBeLessThan(80);

  // 書いた内容は、閉じても残り、「…」から捨てられる。
  await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "修正依頼・質問" }).click();
  await expect(field).toHaveValue("在庫が0個なら「在庫なし」と出す");
  await dialog.getByRole("button", { name: "その他の操作" }).click();
  await page.getByRole("menuitem", { name: "破棄" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "修正依頼・質問" }).click();
  await expect(field).toHaveValue("");
});

test.describe("a request that cannot be sent", () => {
  const REQUEST_API = /\/api\/work-items\/[^/]+\/change-request$/;
  // 送れなかった要求を、ブラウザが console.error に出す。
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: REQUEST_API }] },
  });

  test("keeps the text and says why in sight", async ({ page }) => {
    await page.route(REQUEST_API, (route) => route.abort());
    await openScreen(page, showcasePath("/items/:review"), /./);
    await page.getByRole("button", { name: "修正依頼・質問" }).click();
    const dialog = page.getByRole("dialog", { name: "修正依頼・質問" });
    const field = dialog.getByRole("textbox", { name: "依頼の内容" });
    await field.fill("長い依頼の行\n".repeat(60));

    await dialog.getByRole("button", { name: "依頼する" }).click();

    await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("alert")).not.toBeEmpty();
    await expect(field).toHaveValue(/^長い依頼の行/);
  });
});

test("the rows of a select are high enough for a finger", async ({ page }) => {
  await openScreen(page, "/stats/overview", "統計");

  await page.getByRole("combobox", { name: "期間" }).click();

  await expect(page.getByRole("option")).toHaveCount(3);
  for (const option of await page.getByRole("option").all()) {
    // 開くときに大きさが動くので、動きを含まない高さを測る。
    expect(
      await option.evaluate((element) => element.clientHeight),
    ).toBeGreaterThanOrEqual(FINGER);
  }
});

test("the pages of the docs are chosen from a sheet", async ({ page }) => {
  await openScreen(page, "/docs/overview", "概要");
  const opener = page.getByRole("button", {
    name: "ドキュメントのページ 概要",
  });

  await opener.click();
  const sheet = page.getByRole("dialog", { name: "ドキュメントのページ" });
  await expect(sheet.getByRole("link", { name: "概要" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();

  await opener.click();
  await sheet.getByRole("link", { name: "セットアップ" }).click();

  await expect(sheet).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "セットアップ" }),
  ).toBeFocused();
});

test("the sheet of the docs opens at the page being read", async ({ page }) => {
  await openScreen(page, "/docs/upgrading", /./);

  await page.getByRole("button", { name: /^ドキュメントのページ/ }).click();

  await expect(
    page
      .getByRole("dialog", { name: "ドキュメントのページ" })
      .locator('[aria-current="page"]'),
  ).toBeInViewport({ ratio: 1 });
});

test("turning the phone sideways keeps what was chosen", async ({ page }) => {
  const sheet = await openCloseDialog(page);
  const reason = sheet.getByRole("radio").nth(1);
  await reason.click();

  await page.setViewportSize({ width: PHONE.height, height: PHONE.width });

  await expect(reason).toBeChecked();
});

// 後ろの画面が流れるのは iPhone の Safari だけで、ここでは起きない。流さない指定が付いているかで確かめる。
for (const [name, path, title, button] of [
  ["the dialog to add a task", "/", "タスク", "タスクを追加"],
  ["the dialog to add a product", "/menu", "メニュー", "プロダクトを追加"],
  ["the assistant", "/", "タスク", "アシスタントに聞く"],
] as const) {
  test(`${name} takes the focus without scrolling the screen behind`, async ({
    page,
  }) => {
    await openScreen(page, path, title);
    await page.evaluate(() => {
      // oxlint-disable-next-line typescript/unbound-method -- 下の call で、呼ばれた要素を渡す
      const focus = HTMLElement.prototype.focus;
      HTMLElement.prototype.focus = function (options) {
        if (this.closest('[role="dialog"]') !== null) {
          document.documentElement.dataset["scrolls"] = String(
            options?.preventScroll !== true,
          );
        }
        focus.call(this, options);
      };
    });

    await page.getByRole("button", { name: button }).click();
    await expect(
      page.getByRole("dialog").getByRole("textbox").first(),
    ).toBeFocused();

    await expect(page.locator("html")).toHaveAttribute("data-scrolls", "false");
  });
}
