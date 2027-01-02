/**
 * 設定の「モデル」のまとまりで、選んだ値がすぐ保存され、読み直しても残ることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 見本も着手も要らないので、空の DB で、着手しないまま起こす。
 * 決まりの SSOT は docs/ui/settings.md の「「モデル」のまとまり」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: false });

// 見えない続きの前に、ブラウザが空白を入れることがある。
const REVIEW_EFFORT = /^レビュー\s*の effort$/;
const BASE_MODEL = /^基本\s*のモデル$/;
const REVIEW_MODEL = /^レビュー\s*のモデル$/;
const TEXT_MODEL = /^PR の本文と回答\s*のモデル$/;

async function choose(page: Page, name: RegExp, option: string) {
  const saved = page.waitForResponse(
    (response) => response.request().method() === "PATCH",
  );
  await page.getByRole("combobox", { name }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await saved;
}

test("the effort of the review is kept after a reload", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/work`, "設定");
  const review = page.getByRole("combobox", { name: REVIEW_EFFORT });
  await expect(review).toHaveText("基本と同じ");

  await choose(page, REVIEW_EFFORT, "xhigh");
  await page.reload();

  await expect(review).toHaveText("xhigh");
});

test("the model of each kind of work can be chosen after the base model", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/work`, "設定");
  const review = page.getByRole("combobox", { name: REVIEW_MODEL });
  await expect(review).toHaveCount(0);

  await choose(page, BASE_MODEL, "Opus");
  await choose(page, REVIEW_MODEL, "Sonnet");
  await page.reload();

  await expect(review).toHaveText("Sonnet");
});

// PR の本文と回答は、実装のセッションを続けるので、別の CLI のモデルのままでは、サーバーが断る。
test("a base model of codex gives up the claude model of the text", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/work`, "設定");
  const text = page.getByRole("combobox", { name: TEXT_MODEL });
  await choose(page, BASE_MODEL, "Opus");
  await choose(page, TEXT_MODEL, "Haiku");

  await choose(page, BASE_MODEL, "GPT-6.2 Sol");
  await page.reload();

  await expect(text).toHaveText("基本と同じ");
});

// 偽の codex は、いつも、ログインしていないと答える。
test("a codex model of the review shows how to log in to codex", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/work`, "設定");
  const login = page.getByRole("heading", { name: "Codex のログイン" });
  await choose(page, BASE_MODEL, "Opus");
  await expect(login).toHaveCount(0);

  await choose(page, REVIEW_MODEL, "GPT-6 Luna");

  await expect(login).toBeVisible();
  await expect(page.getByText(/^CODEX_HOME=.* codex login$/)).toBeVisible();

  await choose(page, REVIEW_MODEL, "Sonnet");

  await expect(login).toHaveCount(0);
});

test("the link under the base model opens the guide on the models of codex", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/work`, "設定");

  await page
    .getByRole("link", { name: "GPT のモデルの準備と制限を見る" })
    .click();

  await expect(
    page.getByRole("heading", { name: "GPT のモデルを使う" }),
  ).toBeInViewport();
});
