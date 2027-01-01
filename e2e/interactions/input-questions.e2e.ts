/**
 * 入力待ちのカードの、要点と「決めること」を確かめる。
 *
 * 選んだ答えと補足を1つの文にして送ること、要点が後から届いても書きかけの補足が残ること、もう済んでいた止まりでは完了にする操作が主になることを見る。
 * サーバーの状態は変えないので、操作の応答は差し替える。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const CONTINUE = /\/continue$/;
const COMPLETE = /\/complete-no-change$/;

// 画面は、5秒ごとに読み直す。
const RELOAD_MS = 15_000;

async function openCard(page: Page, template: string, title: string) {
  await openScreen(page, showcasePath(template), title);
  return page.getByRole("region", { name: "入力待ち" });
}

const openDeciding = (page: Page) =>
  openCard(
    page,
    "/items/:awaiting-input/runs",
    "注文の API で、割引コードの併用を止める",
  );

const openSettled = (page: Page) =>
  openCard(
    page,
    "/items/:unchanged-stop/runs",
    "注文の API で、送料の端数を切り捨てにする",
  );

test("the answers and the note go together to the run that goes on", async ({
  page,
}) => {
  const card = await openDeciding(page);
  await expect(card.getByText("未回答の点が2件あり")).toBeVisible();

  // 選ばない問いには勧めがある。人が選んでいない勧めは、送らない。
  await card.getByRole("radio", { name: "割引コードだけを止める" }).click();
  await expect(card.getByText("未回答の点が1件あり")).toBeVisible();
  await card.getByRole("textbox", { name: /^補足/ }).fill("急ぎません。");
  await page.route(CONTINUE, (route) => route.fulfill({ json: {} }));
  const sent = page.waitForRequest(CONTINUE);
  await page.keyboard.press("Control+Enter");

  expect((await sent).postDataJSON().note).toBe(
    [
      "「クーポンとポイントの併用も、止めますか？」には「割引コードだけを止める」",
      "",
      "急ぎません。",
    ].join("\n"),
  );
});

test.describe("when the screen cannot be read again after the answer went through", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /status of 400/, url: /\/api\/work-items\// }],
    },
  });

  test("tells that the answer was accepted", async ({ page }) => {
    const card = await openDeciding(page);
    await page.route(CONTINUE, (route) => route.fulfill({ status: 204 }));
    await page.route(/\/api\/work-items\/[^/]+$/, (route) =>
      route.fulfill({ status: 400, json: {} }),
    );

    await card.getByRole("textbox", { name: /^補足/ }).fill("急ぎません。");
    await page.keyboard.press("Control+Enter");

    await expect(card).toContainText("続ける操作は受け付けました。");
  });
});

test("the last message of the agent opens with Enter", async ({ page }) => {
  const card = await openDeciding(page);
  const row = card.getByRole("button", {
    name: "エージェントが最後に書いた文",
  });
  await expect(card.getByText("済んだこと")).toBeHidden();

  await row.press("Enter");

  await expect(card.getByText("済んだこと")).toBeVisible();
});

// 要点をまだ作っていない応答にする。戻す関数を返す。
async function hideBrief(page: Page): Promise<() => Promise<void>> {
  const detail = /\/api\/work-items\/[^/]+$/;
  await page.route(detail, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({
      response,
      body: body
        .replace(/"brief":\{.*?\}(?=,"askedAt")/s, '"brief":null')
        .replace(/"stopKind":"\w+"/, '"stopKind":null'),
    });
  });
  return () => page.unroute(detail);
}

test("a brief that arrives later takes the place of the message, and keeps the note", async ({
  page,
}) => {
  const show = await hideBrief(page);
  const card = await openDeciding(page);
  await expect(card.getByText("済んだこと")).toBeVisible();
  const note = card.getByRole("textbox", { name: /^補足/ });
  await note.fill("書きかけ");

  await show();

  await expect(card.getByRole("heading", { name: "決めること" })).toBeVisible({
    timeout: RELOAD_MS,
  });
  await expect(note).toHaveValue("書きかけ");
});

test.describe("a stop whose work was already done", () => {
  test("is finished with the main button, and not continued by the shortcut there", async ({
    page,
  }) => {
    const card = await openSettled(page);
    const sent: string[] = [];
    await page.route(CONTINUE, (route) => {
      sent.push("continue");
      return route.fulfill({ json: {} });
    });
    await page.route(COMPLETE, (route) => {
      sent.push("complete");
      return route.fulfill({ json: {} });
    });
    await expect(
      card.getByRole("button", { name: "続ける", exact: true }),
    ).toHaveCount(0);

    const finish = card.getByRole("button", { name: "変更不要で完了にする" });
    await finish.focus();
    await page.keyboard.press("Control+Enter");
    await finish.press("Enter");

    await expect.poll(() => sent).toContain("complete");
    expect(sent).not.toContain("continue");
  });

  test("keeps the buttons where they are when its brief arrives later", async ({
    page,
  }) => {
    const show = await hideBrief(page);
    const card = await openSettled(page);
    const note = card.getByRole("textbox", { name: /^補足/ });
    await note.fill("書きかけ");
    await show();
    await expect(card.getByText("すでに切り捨てになっていたため")).toBeVisible({
      timeout: RELOAD_MS,
    });

    await expect(note).toBeFocused();
    await expect(
      card.getByRole("button", { name: "続ける", exact: true }),
    ).toBeVisible();
  });

  test("goes on with a note after its row is opened", async ({ page }) => {
    const card = await openSettled(page);
    await card.getByRole("button", { name: "補足して続ける" }).press("Enter");
    await card
      .getByRole("textbox", { name: /^補足/ })
      .fill("端数は、切り上げにしてください。");
    await page.route(CONTINUE, (route) => route.fulfill({ json: {} }));
    const sent = page.waitForRequest(CONTINUE);
    await card.getByRole("button", { name: "続ける", exact: true }).click();

    expect((await sent).postDataJSON().note).toBe(
      "端数は、切り上げにしてください。",
    );
  });
});
