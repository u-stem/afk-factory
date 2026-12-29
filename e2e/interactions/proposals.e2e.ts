/**
 * 改善案の一覧と詳細を、開いて読む動きを確かめる。決める操作は、`proposal-decisions.e2e.ts` が確かめる。
 *
 * 何も送らないので、共有のサーバーで流せる。
 * 案の番号と、置く区切りは、見本が決める(`tools/showcase/audit-fixtures.ts`)。
 * 決まりの SSOT は docs/ui/proposals.md にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const REPEATED = "頼まれていない整形を、差分から外させる";
const ONCE = "レビューの担当に、同じ種類の入力をまとめて試させる";
const AGAIN = "検証の失敗を、入力待ちの前に直させる";

const section = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });

test("the list shows what to decide first, and folds the rest", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "改善案");

  await expect(
    page.getByRole("main").getByRole("heading", { level: 2 }),
  ).toHaveText([
    "重大1件",
    "修正後に繰り返し1件",
    "繰り返し2件",
    "1回だけ1件",
    "タスクにした1件",
    "見送った2件",
  ]);
  await expect(page.getByRole("link", { name: ONCE })).toBeHidden();
});

test("a row opens its page, and going back returns to the row in the section that was opened", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "改善案");
  const fold = page.getByRole("button", { name: /^1回だけ/ });
  await fold.press("Enter");
  await expect(fold).toHaveAttribute("aria-expanded", "true");

  await page.getByRole("link", { name: ONCE }).press("Enter");
  await expect(heading(page, ONCE)).toBeFocused();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("link", { name: "改善案", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "改善案に戻る" }).press("Enter");

  await expect(page.getByRole("link", { name: ONCE })).toBeFocused();
});

test("the page tells the proposal from the problem, and marks when it was fixed", async ({
  page,
}) => {
  await openScreen(page, "/proposals/5", AGAIN);

  await expect(page.getByText("改善案 #5")).toBeVisible();
  await expect(
    section(page, "起きた問題").getByRole("heading", { level: 3 }),
  ).toHaveText("検証の失敗を、直さないまま、入力待ちにしている");
  await expect(
    section(page, "同じ改善案で防げた、ほかの問題").getByRole("listitem"),
  ).toHaveText([/^AFK-\d+ で修正/, /^検証の失敗を/]);
});

test("another problem opens with Enter and closes with Space", async ({
  page,
}) => {
  await openScreen(page, "/proposals/5", AGAIN);
  const others = section(page, "同じ改善案で防げた、ほかの問題");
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
    page.getByRole("group", { name: "この改善案" }).getByRole("option"),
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
  const actions = page.getByRole("region", { name: "この改善案の操作" });
  await expect(actions.getByRole("button")).toHaveText([
    "見送る",
    "タスクにする",
  ]);
});

test("a path that is not a number of a proposal is not found", async ({
  page,
}) => {
  await openScreen(page, "/proposals/abc", "ページが見つかりません");
});
