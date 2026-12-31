/**
 * 設計の確認の「決めること」に、画面で答えられることを確かめる。
 *
 * 勧める選択肢を選んであること、キーボードだけで選び直して自分の文も書けること、ほかのタブから戻っても選びが残ること、設計がやり直されたら選びを持ち越さないこと、承認と一緒に答えを送ることを見る。
 * サーバーの状態は変えないので、承認の応答は差し替える。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { chooseWith, openScreen } from "./screen";

const APPROVAL = /\/design-approval$/;

// 画面は、5秒ごとに読み直す。
const RELOAD_MS = 15_000;

async function openGate(page: Page) {
  await openScreen(
    page,
    showcasePath("/items/:combined-gate/runs"),
    "在庫が少なくなった商品を、店の人にメールで知らせる",
  );
  const questions = page.getByRole("region", { name: "決めること" });
  return {
    questions,
    row: (name: RegExp) => questions.getByRole("button", { name }),
    group: (name: RegExp) => questions.getByRole("radiogroup", { name }),
  };
}

// 承認を押して、送った答えを返す。
async function approvedAnswers(page: Page): Promise<unknown> {
  await page.route(APPROVAL, (route) => route.fulfill({ json: {} }));
  const sent = page.waitForRequest(APPROVAL);
  await page.getByRole("button", { name: "この設計で進める" }).press("Enter");
  return (await sent).postDataJSON().answers;
}

test("the recommended options are sent as they are, without the question that has none", async ({
  page,
}) => {
  const { row } = await openGate(page);
  await expect(row(/メールは、いつ/)).toContainText("注文の確定のたびおすすめ");
  await expect(row(/宛先は/)).toContainText("回答してください");
  await expect(page.getByText("未回答の点が1件あり")).toBeVisible();

  expect(await approvedAnswers(page)).toEqual([
    { question: 0, answer: "知らせない" },
    { question: 1, answer: "注文の確定のたび" },
  ]);
});

test("the keyboard alone chooses another option and writes an own answer", async ({
  page,
}) => {
  const { row, group } = await openGate(page);
  await row(/メールは、いつ/).press("Enter");
  await group(/メールは、いつ/)
    .getByRole("radio", { name: /注文の確定のたび/ })
    .focus();
  await chooseWith(
    page,
    "ArrowDown",
    group(/メールは、いつ/).getByRole("radio", { name: "1日1回まとめて" }),
  );
  await expect(row(/メールは、いつ/)).toContainText("1日1回まとめて");

  await group(/宛先は/)
    .getByRole("radio", { name: "店の代表のアドレス" })
    .focus();
  await chooseWith(
    page,
    "ArrowUp",
    group(/宛先は/).getByRole("radio", { name: "自分で書く" }),
  );
  await page.keyboard.press("Tab");
  await page.keyboard.type("発注の担当者");
  await expect(row(/宛先は/)).toContainText("発注の担当者");
  await expect(page.getByText("未回答の点が1件あり")).toBeHidden();

  expect(await approvedAnswers(page)).toEqual([
    { question: 0, answer: "知らせない" },
    { question: 1, answer: "1日1回まとめて" },
    { question: 2, answer: "発注の担当者" },
  ]);
});

test("the choices stay while another tab is read", async ({ page }) => {
  const { row, group } = await openGate(page);
  await group(/宛先は/)
    .getByRole("radio", { name: "管理者の全員" })
    .click();

  const tabs = page.getByRole("navigation", { name: "タスク", exact: true });
  await tabs.getByRole("link", { name: "説明" }).click();
  await expect(row(/宛先は/)).toBeHidden();
  await tabs.getByRole("link", { name: "状況" }).click();

  await expect(row(/宛先は/)).toContainText("管理者の全員");
});

test("the choices do not move to the questions of a design that was written again", async ({
  page,
}) => {
  const { row, group } = await openGate(page);
  await group(/宛先は/)
    .getByRole("radio", { name: "管理者の全員" })
    .click();

  // ほかの画面から設計をやり直して、新しい実行が、別の問いで止まったときの読み直し。
  await page.route(/\/api\/work-items\/[^/]+\/runs$/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const [, runId = ""] = /"id":"([^"]+)"/.exec(body) ?? [];
    await route.fulfill({
      response,
      body: body
        .replaceAll(runId, "00000000-0000-4000-8000-000000000000")
        .replaceAll(/"digest":"[0-9a-f]{64}"/g, `"digest":"${"0".repeat(64)}"`)
        .replaceAll("宛先は、だれにしますか？", "件名は、どうしますか？"),
    });
  });

  await expect(row(/件名は/)).toContainText("回答してください", {
    timeout: RELOAD_MS,
  });
  expect(await approvedAnswers(page)).toEqual([
    { question: 0, answer: "知らせない" },
    { question: 1, answer: "注文の確定のたび" },
  ]);
});
