/**
 * effort の選択欄で値を選ぶと、最近の実行で使われた値の文が消え、「指定しない」に戻すと、また出ることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 文は、見本の起動の記録(`tools/showcase/launches.ts` と `stats-fixtures.ts`)から出る。
 * 決まりの SSOT は docs/ui/settings.md の「「モデル」と「effort」の行」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

// 見えない続きの前に、ブラウザが空白を入れることがある。
const EFFORT_SELECT = /^基本\s*の effort$/;
const REVIEW_SELECT = /^レビュー\s*の effort$/;

// 統計の見本の起動は、サーバーが起動してから集計を埋めるので、ほかのモデルが前に並ぶことがある。
const NOTE = /^最近の実行で使われた effort: .*claude-opus-5-6 は medium/;

test("the efforts of the recent runs show only while no effort is chosen", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/agent`, "設定");
  const select = page.getByRole("combobox", { name: EFFORT_SELECT });
  const note = page.getByText(NOTE);
  await expect(select).toHaveText("指定しない");
  await expect(note).toBeVisible();

  await select.click();
  await page.getByRole("option", { name: "high", exact: true }).click();
  await expect(select).toHaveText("high");
  await expect(note).toHaveCount(0);

  await select.click();
  await page.getByRole("option", { name: "指定しない" }).click();
  await expect(select).toHaveText("指定しない");
  await expect(note).toBeVisible();
});

test("the effort of the review is kept, and the note of the base stays", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/agent`, "設定");
  const review = page.getByRole("combobox", { name: REVIEW_SELECT });
  await expect(review).toHaveText("基本と同じ");

  const saved = page.waitForResponse(
    (response) => response.request().method() === "PATCH",
  );
  await review.click();
  await page.getByRole("option", { name: "xhigh", exact: true }).click();
  await saved;
  await page.reload();

  await expect(review).toHaveText("xhigh");
  await expect(page.getByText(NOTE)).toBeVisible();
});

test("the note keeps the last efforts when a later read fails", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/agent`, "設定");
  const select = page.getByRole("combobox", { name: EFFORT_SELECT });
  const note = page.getByText(NOTE);
  await expect(note).toBeVisible();
  await page.route("**/api/recent-efforts", (route) =>
    route.fulfill({ status: 500 }),
  );

  // 選んで保存すると、ページの loader が読み直す。値は「指定しない」のまま変えず、基本のモデルを選ぶ。
  const failed = page.waitForResponse("**/api/recent-efforts");
  await page.getByRole("combobox", { name: /^基本\s*のモデル$/ }).click();
  await page.getByRole("option", { name: "Opus", exact: true }).click();
  await failed;
  // 読み直しが画面に届いてから確かめるため、もう一度読み直させる。
  const again = page.waitForResponse("**/api/recent-efforts");
  await page.getByRole("combobox", { name: /^レビュー\s*のモデル$/ }).click();
  await page.getByRole("option", { name: "Sonnet", exact: true }).click();
  await again;

  await expect(select).toHaveText("指定しない");
  await expect(note).toBeVisible();
});

test("the page opens without the note when the efforts cannot be read", async ({
  factory,
  page,
}) => {
  await page.route("**/api/recent-efforts", (route) =>
    route.fulfill({ status: 500 }),
  );
  await openScreen(page, `${factory.url}/settings/agent`, "設定");

  await expect(page.getByRole("combobox", { name: EFFORT_SELECT })).toHaveText(
    "指定しない",
  );
  await expect(page.getByText("最近の実行で使われた effort")).toHaveCount(0);
});
