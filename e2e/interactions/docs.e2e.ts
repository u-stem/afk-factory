/**
 * ドキュメントの画面の、ページの移動と、見出しへのリンクを確かめる。
 *
 * 決まりの SSOT は docs/ui/docs.md にある。
 */

import { expect, test } from "@e2e/fixtures";

import { openScreen } from "./screen";

test("the sidebar opens the first page and the list of pages moves to another", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  await page
    .getByRole("navigation", { name: "メイン" })
    .getByRole("link", { name: "ドキュメント" })
    .click();
  await expect(page).toHaveURL(/\/docs\/overview$/);

  const pages = page.getByRole("navigation", { name: "ドキュメントのページ" });
  await pages.getByRole("link", { name: "タスクの流れ" }).click();

  const heading = page.getByRole("heading", {
    level: 1,
    name: "タスクの流れ",
  });
  await expect(heading).toBeFocused();
  await expect(
    pages.getByRole("link", { name: "タスクの流れ" }),
  ).toHaveAttribute("aria-current", "page");
});

test("a link with a heading opens the page at the heading", async ({
  page,
}) => {
  await openScreen(
    page,
    `/docs/work-items#${encodeURIComponent("入力待ちになったら")}`,
    "タスクの流れ",
  );

  await expect(
    page.getByRole("heading", { level: 2, name: "入力待ちになったら" }),
  ).toBeInViewport();
});

test("the palette opens the docs", async ({ page }) => {
  await openScreen(page, "/", "タスク");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await palette.getByRole("combobox").fill("ドキュメント");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/docs\/overview$/);
});

test("the palette finds a heading and opens the page at it", async ({
  page,
}) => {
  await openScreen(page, "/docs/cli", "CLI を使う");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "検索と操作" });
  await palette.getByRole("combobox").fill("入力待ちに");
  await palette.getByRole("option", { name: "入力待ちになったら" }).click();

  await expect(page).toHaveURL(
    new RegExp(`/docs/work-items#${encodeURIComponent("入力待ちになったら")}$`),
  );
  await expect(
    page.getByRole("heading", { level: 2, name: "入力待ちになったら" }),
  ).toBeInViewport();
});

test("the link of a heading changes the URL without adding to the history", async ({
  page,
}) => {
  await openScreen(page, "/docs/work-items", "タスクの流れ");
  const before = await page.evaluate(() => history.length);

  await page.getByRole("link", { name: "「状態の意味」へのリンク" }).click();

  await expect(page).toHaveURL(
    new RegExp(`#${encodeURIComponent("状態の意味")}$`),
  );
  await expect(
    page.getByRole("heading", { level: 2, name: "状態の意味" }),
  ).toBeInViewport();
  expect(await page.evaluate(() => history.length)).toBe(before);
});

test("the select moves to another page on a narrow window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 844 });
  await openScreen(page, "/docs/overview", "概要");

  await page.getByRole("combobox", { name: "ドキュメントのページ" }).click();
  await page.getByRole("option", { name: "CLI を使う" }).click();

  await expect(page).toHaveURL(/\/docs\/cli$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "CLI を使う" }),
  ).toBeVisible();
});

test("an unknown page is not found, and the sidebar leads back to the first page", async ({
  page,
}) => {
  await openScreen(page, "/docs/nope", "ページが見つかりません");

  await page
    .getByRole("navigation", { name: "メイン" })
    .getByRole("link", { name: "ドキュメント" })
    .click();

  await expect(page).toHaveURL(/\/docs\/overview$/);
});

test("the list of pages shows the headings of the open page at the usual width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openScreen(page, "/docs/overview", "概要");
  const pages = page.getByRole("navigation", { name: "ドキュメントのページ" });

  await pages.getByRole("link", { name: "タスクの流れ" }).click();
  await pages.getByRole("button", { name: "入力待ちになったら" }).click();

  await expect(
    page.getByRole("heading", { level: 2, name: "入力待ちになったら" }),
  ).toBeInViewport();
});

test("the list of pages follows the heading being read near its end", async ({
  page,
}) => {
  // 目次が窓に収まらない低さにする。収まると、一覧が動かなくても、最後の見出しまで見える。
  await page.setViewportSize({ width: 1280, height: 400 });
  await openScreen(page, "/docs/troubleshooting", "困ったとき");
  const pages = page.getByRole("navigation", { name: "ドキュメントのページ" });
  const current = pages.locator('[aria-current="location"]');
  await expect(current).toHaveText("まず見るところ");
  await expect(current).toBeInViewport({ ratio: 1 });

  await page.keyboard.press("End");

  await expect(current).toHaveText("更新が失敗した");
  await expect(current).toBeInViewport({ ratio: 1 });
});

test("a table with four columns keeps a short word on one line on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, "/docs/work-items", "タスクの流れ");

  const lines = await page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "戻し方" }) })
    .getByRole("cell", { name: "一時停止", exact: true })
    .evaluate((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return new Set([...range.getClientRects()].map((rect) => rect.top)).size;
    });

  expect(lines).toBe(1);
});
