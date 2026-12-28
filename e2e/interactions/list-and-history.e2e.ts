/**
 * 作業項目の一覧と履歴の操作を、キーボードで確かめる。
 *
 * 履歴との行き来、履歴に並べるものを選ぶ操作、前にタブだったパスの転送、親と「止めているもの」の開閉である。
 * 残った元の Issue の行が、プロダクトで絞られることと、読めなくても一覧を隠さないことも確かめる。
 * 並べ替えは、項目を書き換えるので、list-reorder.e2e.ts にある。
 *
 * 決まりの SSOT は docs/ui/list.md にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";
import { LEFTOVER_ISSUE_ITEMS } from "@tools/showcase/seed";

import { openScreen } from "./screen";

const LIST_URL = /:\d+\/$/;

function historyLink(page: Page) {
  return page.getByRole("link", { name: "履歴を見る" });
}

test("the list leads to the history, and going back returns to the link", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");

  await historyLink(page).press("Enter");
  await expect(page).toHaveURL(/\/history$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "履歴" }),
  ).toBeFocused();

  await page
    .getByRole("link", { name: /作業項目$/ })
    .last()
    .press("Enter");
  await expect(page).toHaveURL(LIST_URL);
  await expect(historyLink(page)).toBeFocused();
});

// 直接開くか読み込み直すと、直前の画面を覚えていない。そのときの「戻る」は、上の階層へ上がり続ける。
test("going back from an item opened directly climbs to the list and never turns around", async ({
  page,
}) => {
  await openScreen(page, "/history", "履歴");
  const item = await page
    .getByRole("main")
    .locator('a[href^="/items/"]')
    .first()
    .getAttribute("href");
  await openScreen(page, item ?? "", /.+/);

  await page.getByRole("link", { name: "履歴に戻る" }).click();
  await expect(page).toHaveURL(/\/history$/);
  await page.getByRole("link", { name: "作業項目に戻る" }).click();
  await expect(page).toHaveURL(LIST_URL);
});

test("the select of the history adds the reviews without adding history", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");
  await historyLink(page).press("Enter");
  const select = page.getByRole("combobox", { name: "並べる項目" });
  const review = page.getByRole("link", { name: /store-web#77 のレビュー/ });
  await expect(select).toHaveText("作業");
  await expect(review).toBeHidden();

  await select.press("Enter");
  await page.getByRole("option", { name: "すべて" }).press("Enter");
  await expect(page).toHaveURL(/\/history\?show=all$/);
  await expect(review).toBeVisible();
  await expect(select).toHaveText("すべて");
  await expect(select).toBeFocused();

  await select.press("Enter");
  await page.getByRole("option", { name: "作業" }).press("Enter");
  await expect(page).toHaveURL(/\/history$/);
  await expect(review).toBeHidden();

  await page.goBack();
  await expect(page).toHaveURL(LIST_URL);
});

test("the history keeps the sub-items inside the row of their parent", async ({
  page,
}) => {
  await openScreen(page, "/history", "履歴");
  const main = page.getByRole("main");
  const parent = main.getByRole("link", {
    name: "注文の履歴を、CSV で書き出せるようにする",
  });
  const toggle = main.getByRole("button", {
    name: "注文の履歴を、CSV で書き出せるようにする のサブ項目4件",
  });
  const child = main.getByRole("link", {
    name: "商品の詳細に、レビューの一覧を出す",
  });
  await expect(parent).toHaveCount(1);
  await expect(child).toHaveCount(0);

  await toggle.press("Enter");
  await child.press("Enter");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "商品の詳細に、レビューの一覧を出す",
    }),
  ).toBeFocused();

  // 戻ると行は閉じているが、親の行から続けられる。
  await page.getByRole("link", { name: "履歴に戻る" }).press("Enter");
  await expect(parent).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

for (const [old, now, title] of [
  ["/attention", LIST_URL, "作業項目"],
  ["/auto", LIST_URL, "作業項目"],
  ["/held", LIST_URL, "作業項目"],
  ["/done?show=all", /\/history\?show=all$/, "履歴"],
  ["/products/:store/auto", /\/products\/[^/]+$/, "ストア"],
  ["/products/:store/done", /\/products\/[^/]+\/history$/, "ストアの履歴"],
] as const) {
  test(`the old address ${old} opens the screen that took its place`, async ({
    page,
  }) => {
    // 見本のパスには古いものがないので、プロダクトの ID だけを差し替える。
    const path = old.replace(
      "/products/:store",
      showcasePath("/products/:store"),
    );

    await openScreen(page, path, title);

    await expect(page).toHaveURL(now);
  });
}

test("a parent opens all its sub-items, with the finished ones, and closes them", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");
  const toggle = page.getByRole("button", {
    name: "商品のページに、お客さんのレビューを出す のサブ項目 1 / 4 完了",
  });
  const section = page.getByRole("region", { name: /^進行中/ });
  const finished = section.getByRole("link", {
    name: "レビューの表と、読む API を足す",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(finished).toHaveCount(0);

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(finished).toHaveAccessibleDescription(/完了/);

  await toggle.press("Enter");
  await expect(finished).toHaveCount(0);
  await expect(toggle).toBeFocused();
});

test("a sub-item on a row of its own has a mark that names its parent", async ({
  page,
}) => {
  const note = "「商品のページに、お客さんのレビューを出す」のサブ項目";
  await openScreen(page, "/", "作業項目");
  const row = page.getByRole("link", {
    name: "商品の詳細に、レビューの一覧を出す",
  });

  await expect(row).toHaveAccessibleDescription(new RegExp(`^${note}`));
  await row.locator("svg").hover();
  await expect(page.getByRole("tooltip")).toHaveText(note);

  await row.locator("svg").click();
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "商品の詳細に、レビューの一覧を出す",
    }),
  ).toBeVisible();
});

test("the held work shows only its heading until it is opened", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");
  const held = page.getByRole("region", { name: /^止めているもの/ });
  const toggle = held.getByRole("button", { name: /^止めているもの/ });
  await expect(held.getByRole("listitem")).toHaveCount(0);

  await toggle.press("Enter");

  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(held.getByRole("listitem").first()).toBeVisible();
});

test("a row tells why it waits and what to do next with its link", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");
  const turns = page.getByRole("region", { name: /^要対応/ });

  await expect(
    turns.getByRole("link", { name: "カートの合計を、割引のあとの額で出す" }),
  ).toHaveAccessibleDescription(
    "マージの後の CI が失敗しました CI を確かめる (新しいタブで開く)",
  );
});

// 元の Issue が残っている項目の行。
function leftoverRow(page: Page) {
  return page
    .getByRole("region", { name: /^要対応/ })
    .getByRole("link", { name: LEFTOVER_ISSUE_ITEMS.open.issue.title });
}

test("the page of a product tells only about the issues left open in that product", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/products/:store"), "ストア");
  await expect(leftoverRow(page)).toHaveAccessibleDescription(/残すか選ぶ/);

  await openScreen(page, showcasePath("/products/:blog"), "ブログ");
  await expect(leftoverRow(page)).toHaveCount(0);
});

test.describe("when the issues left open cannot be read", () => {
  const LEFTOVER_API = /\/api\/work-items\/leftover-issues$/;
  test.use({
    allowedErrors: { patterns: [{ text: /ERR_FAILED/, url: LEFTOVER_API }] },
  });

  test("the list still shows the other work", async ({ page }) => {
    await page.route(LEFTOVER_API, (route) => route.abort());
    const failed = page.waitForEvent("requestfailed", (request) =>
      LEFTOVER_API.test(request.url()),
    );

    await openScreen(page, "/", "作業項目");

    await failed;
    await expect(historyLink(page)).toBeVisible();
    await expect(leftoverRow(page)).toHaveCount(0);
  });
});
