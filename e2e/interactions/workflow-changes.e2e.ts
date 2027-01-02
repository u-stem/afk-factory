/**
 * 「ワークフローの変更」の節に、見えない文字の印と、注意の文が出ることを確かめる。
 *
 * 見えない文字を持つ見本はないので、API の応答を替える。
 * 印に替えるのはサーバーなので、ここでは、画面が、印と、その文字があるという答えを使うことだけを見る。
 * 決まりの SSOT は docs/ui/detail.md の「ワークフローの変更」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const NOTE = /このファイルには、見えない文字が含まれています/;

// 一覧の1つ目のファイルの答えと、すべてのファイルの中身の答えに、欄を重ねる。
async function rewriteAnswers(
  page: Page,
  rewrite: { readonly file?: object; readonly content?: object },
): Promise<void> {
  await page.route("**/api/work-items/*/runs/*/ci-files", async (route) => {
    const response = await route.fetch();
    const list: { files: object[] } = await response.json();
    const files = list.files.map((file, index) =>
      index === 0 ? { ...file, ...rewrite.file } : file,
    );
    await route.fulfill({ response, json: { ...list, files } });
  });
  await page.route(
    "**/api/work-items/*/runs/*/ci-files/content?*",
    async (route) => {
      const response = await route.fetch();
      const content: object = await response.json();
      await route.fulfill({
        response,
        json: { ...content, ...rewrite.content },
      });
    },
  );
}

const openChanges = (page: Page) =>
  openScreen(page, showcasePath("/items/:ci-files/runs"), /./);

test("a file without hidden characters has no note about them", async ({
  page,
}) => {
  await openChanges(page);

  await expect(page.getByRole("region", { name: /の差分$/ })).not.toHaveCount(
    0,
  );
  await expect(page.getByText(NOTE)).toHaveCount(0);
});

test("the mark in a path is shown with a note, and names the diff", async ({
  page,
}) => {
  const shownPath = ".github/workflows/c<hidden U+200B>i.yml";
  await rewriteAnswers(page, {
    file: { shownPath, hasHiddenCharacters: true },
  });

  await openChanges(page);

  await expect(page.getByText(shownPath, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("region", { name: `${shownPath} の差分` }),
  ).toBeVisible();
  await expect(page.getByText(NOTE)).toHaveCount(1);
});

test("the mark in a diff is shown with a note", async ({ page }) => {
  await rewriteAnswers(page, {
    content: {
      kind: "text",
      before: "on: push\n",
      after: "on: push<hidden U+200B>\n",
      hasHiddenCharacters: true,
    },
  });

  await openChanges(page);

  const diff = page.getByRole("region", { name: /の差分$/ }).first();
  await expect(diff).toContainText("on: push<hidden U+200B>");
  await expect(page.getByText(NOTE).first()).toBeVisible();
});
