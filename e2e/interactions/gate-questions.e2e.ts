/**
 * 設計の確認の「あなたが決めること」に、画面で答えられることを確かめる。
 *
 * 勧める選択肢を選んであること、キーボードだけで選び直して自分の文も書けること、ほかのタブから戻っても選びが残ること、設計がやり直されたら選びを持ち越さないこと、承認と一緒に答えを送ることを見る。
 * サーバーの状態は変えないので、承認の応答は差し替える。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { chooseWith, openScreen } from "./screen";

const APPROVAL = /\/design-approval$/;
const REDO = /\/design-redo$/;

// 触れない問いの答え。勧めを選んである。場合に当たらない問い(4)は、送らない。
const UNTOUCHED = [
  { question: 3, answer: "メール" },
  { question: 5, answer: "商品の名前を入れる" },
];

// 画面は、5秒ごとに読み直す。
const RELOAD_MS = 15_000;

async function openGate(page: Page) {
  await openScreen(
    page,
    showcasePath("/items/:combined-gate/runs"),
    "在庫が少なくなった商品を、店の人にメールで知らせる",
  );
  const questions = page.getByRole("region", { name: "あなたが決めること" });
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

// 「設計をやり直す」を開き、注文を書いて送り、送った注文を返す。注文が undefined なら、残っている文のまま送る。
async function redoWith(page: Page, note: string | undefined) {
  await page.route(REDO, (route) => route.fulfill({ json: {} }));
  await page.getByRole("button", { name: "設計をやり直す" }).press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("一緒に伝える答え")).toBeVisible();
  if (note !== undefined) {
    await dialog.getByRole("textbox", { name: "直してほしい点" }).fill(note);
  }
  const sent = page.waitForRequest(REDO);
  await dialog.getByRole("button", { name: "やり直す" }).click();
  return (await sent).postDataJSON().note;
}

test("the recommended options are sent as they are, without the question that has none", async ({
  page,
}) => {
  const { row } = await openGate(page);
  await expect(row(/メールは、いつ/)).toContainText("注文の確定のたびおすすめ");
  await expect(row(/宛先は/)).toContainText("回答してください");
  await expect(page.getByText("未回答の点が1件あり")).toBeVisible();

  // 「画面の通知にするとき」の問いは、画面の通知を選ばない間は、出さず、送らない。
  await expect(row(/画面の通知にするとき/)).toHaveCount(0);

  expect(await approvedAnswers(page)).toEqual([
    { question: 0, answer: "知らせない" },
    { question: 1, answer: "注文の確定のたび" },
    ...UNTOUCHED,
  ]);
});

test("an option that the design cannot do leads to a new design with the answer in it", async ({
  page,
}) => {
  const { row, group } = await openGate(page);
  const approve = page.getByRole("button", { name: "この設計で進める" });
  await row(/知らせる方法は/).press("Enter");
  await group(/知らせる方法は/)
    .getByRole("radio", { name: /画面の通知/ })
    .click();

  await expect(row(/画面の通知にするとき/)).toBeVisible();
  await expect(
    page.getByText("「画面の通知」は、この設計ではできません。"),
  ).toBeVisible();
  await expect(approve).toBeVisible();

  const sent = await redoWith(page, "");
  expect(sent).toBe(
    [
      "「知らせる方法は、どうしますか？」には「画面の通知」",
      "「画面の通知にするとき、いつまで残しますか？」には「見るまで残す」",
    ].join("\n"),
  );
});

test("the answers go along with a note that was written before them", async ({
  page,
}) => {
  const { row, group } = await openGate(page);
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "設計をやり直す" }).press("Enter");
  await dialog
    .getByRole("textbox", { name: "直してほしい点" })
    .fill("在庫の数え方を変えてください。");
  await expect(dialog.getByText("一緒に伝える答え")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await row(/メールは、いつ/).press("Enter");
  await group(/メールは、いつ/)
    .getByRole("radio", { name: "1日1回まとめて" })
    .click();

  expect(await redoWith(page, undefined)).toBe(
    [
      "「メールは、いつ送りますか？」には「1日1回まとめて」",
      "",
      "在庫の数え方を変えてください。",
    ].join("\n"),
  );
});

test("a question that may stay as it is can still get an own answer", async ({
  page,
}) => {
  const { questions, row, group } = await openGate(page);
  // 初めの3問の後の問いは、今の答えと一緒に、1行ずつ並ぶ。
  await expect(
    questions.getByText("ほか2件は、変えなければ、次のとおりに進みます。"),
  ).toBeVisible();
  await expect(row(/メールの件名は/)).toContainText("商品の名前を入れる");
  await row(/メールの件名は/).press("Enter");
  await group(/メールの件名は/)
    .getByRole("radio", { name: "ほかの答えを書く" })
    .click();
  await group(/メールの件名は/)
    .locator("..")
    .getByRole("textbox")
    .fill("店の名前も入れる");
  // 閉じても、替えた答えだと分かる。
  await row(/メールの件名は/).press("Enter");
  await expect(row(/メールの件名は/)).toContainText("店の名前も入れる変更");

  expect(await approvedAnswers(page)).toContainEqual({
    question: 5,
    answer: "店の名前も入れる",
  });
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
    group(/宛先は/).getByRole("radio", { name: "ほかの答えを書く" }),
  );
  await page.keyboard.press("Tab");
  await page.keyboard.type("発注の担当者");
  await expect(row(/宛先は/)).toContainText("発注の担当者");
  await expect(page.getByText("未回答の点が1件あり")).toBeHidden();

  expect(await approvedAnswers(page)).toEqual([
    { question: 0, answer: "知らせない" },
    { question: 1, answer: "1日1回まとめて" },
    { question: 2, answer: "発注の担当者" },
    ...UNTOUCHED,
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

  await expect(row(/^件名は/)).toContainText("回答してください", {
    timeout: RELOAD_MS,
  });
  expect(await approvedAnswers(page)).toEqual([
    { question: 0, answer: "知らせない" },
    { question: 1, answer: "注文の確定のたび" },
    ...UNTOUCHED,
  ]);
});

test("a note about the requirements does not move to the design", async ({
  page,
}) => {
  const from = showcasePath("/items/:requirements-gate/runs");
  const to = showcasePath("/items/:design-gate/runs");
  await openScreen(page, from, /./);
  const dialog = page.getByRole("dialog");
  const note = dialog.getByRole("textbox", { name: "直してほしい点" });
  await page.getByRole("button", { name: "要件をやり直す" }).press("Enter");
  await note.fill("受け入れ条件を1つ足してください。");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // 要件を承認して、設計ができたときの読み直し。設計の確認を待つ、別のタスクの応答で置き換える。
  const [fromId = "", toId = ""] = [from, to].map((path) => path.split("/")[2]);
  await page.route(
    (url) => url.pathname.startsWith(`/api/work-items/${fromId}`),
    async (route) => {
      const response = await route.fetch({
        url: route.request().url().replace(fromId, toId),
      });
      const body = (await response.text()).replaceAll(toId, fromId);
      await route.fulfill({ response, body });
    },
  );
  await page
    .getByRole("button", { name: "設計をやり直す" })
    .press("Enter", { timeout: RELOAD_MS });

  await expect(
    page.getByRole("dialog", { name: "設計をやり直す" }),
  ).toBeVisible();
  await expect(note).toHaveValue("");
});
