/**
 * 提案の一覧と詳細を、開いて読む動きを確かめる。
 *
 * 何も送らないので、共有のサーバーで流せる。
 * 案の番号と、置く区切りは、見本が決める(`tools/showcase/audit-fixtures.ts`)。
 * 決まりの SSOT は docs/ui/proposals.md にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const ONCE = "レビューの担当に、同じ種類の入力をまとめて試させる";
const AGAIN = "検証の失敗を、入力待ちの前に直させる";

const section = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });

test("the list shows what becomes a task, and folds what waits", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "提案");

  await expect(
    page.getByRole("main").getByRole("heading", { level: 2 }),
  ).toHaveText([
    "タスクの候補3件",
    "タスクにした2件",
    "1回だけ1件",
    "見送った2件",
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
      .getByRole("link", { name: "統計", exact: true }),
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
  ).toHaveText([/^検証の失敗を/, /^AFK-\d+ で修正/]);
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

test("a phone shows the facts under the title", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, "/proposals/5", AGAIN);

  await expect(
    page.getByRole("list", { name: "回数、重さ、防げた段など" }),
  ).toContainText("修正後に");
});

// 見本には、設定の行き先がない。
test("the candidates lead to the setting that turns them into tasks", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "提案");

  await page
    .getByRole("region", { name: /^タスクの候補/ })
    .getByRole("link", { name: "レビューの設定を開く" })
    .press("Enter");

  await expect(
    page.getByRole("combobox", { name: "提案のタスクの行き先" }),
  ).toBeVisible();
});

test("a path that names no proposal is not found", async ({ page }) => {
  await openScreen(page, "/proposals/abc", "ページが見つかりません");
});
