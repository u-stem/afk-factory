/**
 * 提案の一覧と詳細を、開いて読む動きを確かめる。決める操作は、`proposal-decisions.e2e.ts` が確かめる。
 *
 * 何も送らないので、共有のサーバーで流せる。
 * 案と不具合の番号と、置く区切りは、見本が決める(`tools/showcase/audit-fixtures.ts`)。
 * 決まりの SSOT は docs/ui/proposals.md にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { chooseFiles, pngFile } from "./image-input";
import { openScreen } from "./screen";

const REPEATED = "頼まれていない整形を、差分から外させる";
const ONCE = "レビューの担当に、同じ種類の入力をまとめて試させる";
const AGAIN = "検証の失敗を、入力待ちの前に直させる";

const DEFECT = "支払い方法を変えた直後に注文すると、前の支払い方法で請求される";

const section = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });

test("the list shows what to decide first, and folds the rest", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "提案");

  await expect(
    page.getByRole("main").getByRole("heading", { level: 2 }),
  ).toHaveText([
    "見つかった不具合3件",
    "重大1件",
    "修正後に繰り返し1件",
    "繰り返し2件",
    "1回だけ1件",
    "タスクにした1件",
    "見送った3件",
  ]);
  await expect(page.getByRole("link", { name: ONCE })).toBeHidden();
});

test("a row opens its page, and going back returns to the row in the section that was opened", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "提案");
  const fold = page.getByRole("button", { name: /^1回だけ/ });
  await fold.press("Enter");
  await expect(fold).toHaveAttribute("aria-expanded", "true");

  await page.getByRole("link", { name: ONCE }).press("Enter");
  await expect(heading(page, ONCE)).toBeFocused();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("link", { name: "提案", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "提案に戻る" }).press("Enter");

  await expect(page.getByRole("link", { name: ONCE })).toBeFocused();
});

test("the page tells the proposal from the problem, and marks when it was fixed", async ({
  page,
}) => {
  await openScreen(page, "/proposals/5", AGAIN);

  await expect(page.getByText("提案 #5")).toBeVisible();
  await expect(
    section(page, "起きた問題").getByRole("heading", { level: 3 }),
  ).toHaveText("検証の失敗を、直さないまま、入力待ちにしている");
  await expect(
    section(page, "同じ提案で防げた、ほかの問題").getByRole("listitem"),
  ).toHaveText([/^AFK-\d+ で修正/, /^検証の失敗を/]);
});

test("the page of a defect tells who is troubled first, and folds the evidence", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "提案");
  await page.getByRole("link", { name: DEFECT }).press("Enter");
  await expect(heading(page, DEFECT)).toBeFocused();
  await expect(page.getByText("不具合 #3")).toBeVisible();
  await expect(
    page.getByText(/^支払い方法を選び直してすぐに注文した人が/),
  ).toBeVisible();
  const toggle = page.getByRole("button", { name: "根拠と直し方" });
  const files = page.getByRole("list", { name: "根拠のファイル" });
  await expect(files).toBeHidden();

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(files).toBeVisible();

  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(files).toBeHidden();

  await page.getByRole("link", { name: "提案に戻る" }).press("Enter");
  await expect(page.getByRole("link", { name: DEFECT })).toBeFocused();
});

test("another problem opens with Enter and closes with Space", async ({
  page,
}) => {
  await openScreen(page, "/proposals/5", AGAIN);
  const others = section(page, "同じ提案で防げた、ほかの問題");
  const toggle = others.getByRole("button");
  const explanation = others.getByText(/^型検査が落ちたまま/);
  await expect(explanation).toBeHidden();

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(explanation).toBeVisible();

  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(explanation).toBeHidden();
});

test("the command palette offers the same actions as the page", async ({
  page,
}) => {
  await openScreen(page, "/proposals/2", REPEATED);
  // テストのブラウザは、Windows の Chrome を名乗る。
  await page.keyboard.press("Control+k");

  await expect(
    page.getByRole("group", { name: "この提案" }).getByRole("option"),
  ).toHaveText(["タスクにする", "見送る"]);
});

test("a phone shows the facts under the title and the actions within reach", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, "/proposals/5", AGAIN);

  await expect(
    page.getByRole("list", { name: "回数、重さ、防げた段など" }),
  ).toContainText("修正後に1回");
  const actions = page.getByRole("region", { name: "この提案の操作" });
  await expect(actions.getByRole("button")).toHaveText([
    "見送る",
    "タスクにする",
  ]);
});

for (const path of ["/proposals/abc", "/proposals/defects/abc"]) {
  test(`the path ${path}, which names nothing, is not found`, async ({
    page,
  }) => {
    await openScreen(page, path, "ページが見つかりません");
  });
}

// 追加の要求は、サーバーに届けず、テストが答える。サーバーの状態を変えないため。
test("reopening the dialog while an item with an image is being added closes it once the item is added", async ({
  page,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/api\/work-items\/with-images$/, async (route) => {
    await held;
    await route.fulfill({ status: 201, json: { id: "added" } });
  });
  await openScreen(page, "/proposals/2", REPEATED);
  const action = page.getByRole("button", { name: "タスクにする" });
  const dialog = page.getByRole("dialog", { name: "タスクを追加" });
  const images = dialog.getByRole("img", { name: /^画像\d$/ });
  await action.press("Enter");
  await expect(dialog).toBeVisible();
  await chooseFiles(page, [pngFile("a.png")]);
  await expect(images).toHaveCount(1);
  const sent = page.waitForRequest(/\/api\/work-items\/with-images$/);
  await page.keyboard.press("Control+Enter");
  await sent;
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await action.press("Enter");
  await expect(dialog.getByRole("textbox", { name: "タイトル" })).toBeFocused();
  // 閉じたときに捨てた画像は、戻らない。
  await expect(images).toHaveCount(0);

  release();

  // 開いたままだと、同じタスクをもう1つ足せてしまう。
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/を追加しました/).first()).toBeVisible();
});
