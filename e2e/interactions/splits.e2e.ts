/**
 * サブ項目に分ける項目の操作を確かめる。
 *
 * 分ける案のサブ項目の説明の開閉と、承認のボタンの名前と、サブ項目に分けた親にやり直しが出ないことを確かめる。
 * サーバーの状態は変えないので、承認のボタンは押さない。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";

import { openScreen } from "./screen";

test("a child of a split proposal opens with Enter, and the approval says that it splits", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:split-gate/runs"),
    "お気に入りの商品を、一覧で見られるようにする",
  );
  const toggle = page.getByRole("button", {
    name: /レビューの表と、読む API を足す/,
  });
  const description = page.getByText(
    "レビューを保存する表と、商品ごとに読む API を足す。",
  );
  const criteria = page.getByText("受け持つ受け入れ条件");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(description).toBeHidden();
  await expect(criteria).toBeHidden();

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(description).toBeVisible();
  await expect(criteria).toBeVisible();

  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(description).toBeHidden();
  await expect(
    page.getByRole("button", { name: "分けて進める" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "この設計で進める" }),
  ).toHaveCount(0);
});

test("a canceled parent split into children offers no retry in the bar, the menu or the palette", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:split-canceled"),
    "注文の履歴を、CSV で書き出せるようにする",
  );
  await expect(page.getByRole("button", { name: "やり直す" })).toHaveCount(0);

  await page.getByRole("button", { name: "その他の操作" }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "やり直す" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await expect(palette.getByRole("combobox")).toBeFocused();
  await palette.getByRole("combobox").fill("やり直す");
  await expect(palette.getByRole("option", { name: /やり直す/ })).toHaveCount(
    0,
  );
});

test("a child names its parent by the number, tells its title on focus, and opens it", async ({
  page,
}) => {
  const parentTitle = "商品のページに、お客さんのレビューを出す";
  await openScreen(
    page,
    showcasePath("/items/:awaiting-children-child-1"),
    "レビューの表と、読む API を足す",
  );
  const parent = page.getByRole("link", {
    name: new RegExp(`^親 AFK-\\d+ ${parentTitle}$`),
  });
  // 画面に出すのは番号だけ。タイトルは、番号に移ったときに出す。
  await expect(parent).toHaveText(/^AFK-\d+$/);

  // 手前のボタンから、Tab で移る。スクリプトで移すと、Tab を押してからの時間が空いて、出ないことがある(`isTabFocus`)。
  await page.getByRole("button", { name: "その他の操作" }).focus();
  await page.keyboard.press("Tab");
  await expect(parent).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveText(parentTitle);

  await parent.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: parentTitle }),
  ).toBeVisible();
});

test("a child names the items that block it, and each of them names the child it blocks", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:awaiting-children-child-4"),
    "管理画面で、レビューを非表示にできるようにする",
  );
  const attributes = page.getByRole("main").locator("dl");
  // 2つ目のサブ項目は確認待ち、3つ目のサブ項目は着手待ちで、どちらもマージされていない。
  await expect(attributes).toContainText(
    /ブロック元確認待ちAFK-\d+着手待ちAFK-\d+/,
  );
  const blocker = attributes.getByRole("link", {
    name: /^AFK-\d+ 商品の詳細に、レビューの一覧を出す$/,
  });

  await blocker.press("Enter");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "商品の詳細に、レビューの一覧を出す",
    }),
  ).toBeFocused();
  await expect(attributes).toContainText(/ブロック先着手待ちAFK-\d+/);
  await expect(attributes).not.toContainText("ブロック元");

  await page.goBack();
  await expect(blocker).toBeFocused();
});

test("a blocker in the trash is not a link, because its detail cannot be opened", async ({
  page,
}) => {
  // 見本に、ごみ箱に入れたサブ項目はないので、答えの1つ目のブロック元だけを、ごみ箱にあることにする。
  await page.route(/\/api\/work-items\/[^/]+$/, async (route) => {
    const response = await route.fetch();
    const item: WorkItemDetail = await response.json();
    const blocks = item.siblingBlocks;
    await route.fulfill({
      response,
      json: {
        ...item,
        siblingBlocks: blocks && {
          ...blocks,
          blockedBy: blocks.blockedBy.map((blocker, index) =>
            index === 0 ? { ...blocker, deleted: true } : blocker,
          ),
        },
      },
    });
  });
  await openScreen(
    page,
    showcasePath("/items/:awaiting-children-child-4"),
    "管理画面で、レビューを非表示にできるようにする",
  );
  const attributes = page.getByRole("main").locator("dl");
  await expect(attributes).toContainText(
    /ブロック元確認待ちAFK-\d+ ごみ箱着手待ちAFK-\d+/,
  );
  await expect(attributes.getByRole("link", { name: /^AFK-/ })).toHaveCount(1);
});
