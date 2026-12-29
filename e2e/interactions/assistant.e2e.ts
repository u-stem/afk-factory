/**
 * 右下のアシスタントの、開け閉めと、聞く、止める、根拠で移る、断られる動きを確かめる。
 *
 * 質問は1つずつしか受けないので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 答えは、偽の claude の筋書き(`tools/fakes/assistant-fixtures.ts`)である。
 * 決まりの SSOT は docs/ui/assistant.md にある。
 */

import { expect as baseExpect, pipelineTest } from "@e2e/pipeline/fixtures";
import type { Page } from "@playwright/test";

import {
  coversBehindKeyboard,
  KEYBOARD_HEIGHT,
  raiseKeyboard,
} from "./keyboard";
import { openScreen } from "./screen";

const test = pipelineTest({});

// 偽の claude を起こしてから答えが届くまで、混んだ CI では、既定の5秒を超えることがある。
const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 150_000 });

// 見本(`tools/showcase/`)の、着手待ちのタスクの題。
const WAITING_TITLE =
  "パスワードを忘れたときに、メールで届くリンクから新しいパスワードを決められるようにする";

function assistantOf(page: Page) {
  const panel = page.getByRole("dialog", { name: "アシスタント" });
  return {
    button: page.getByRole("button", { name: "アシスタントに聞く" }),
    panel,
    input: panel.getByRole("textbox", { name: "質問" }),
    log: panel.getByRole("log", { name: "会話" }),
    sources: panel.getByRole("list", { name: "根拠" }),
  };
}

test("an example asks at once, and its source opens a page while the conversation stays", async ({
  factory,
  page,
}) => {
  await openScreen(page, factory.url, "タスク");
  const assistant = assistantOf(page);
  await assistant.button.click();
  await expect(assistant.input).toBeFocused();

  await assistant.panel
    .getByRole("button", { name: "今、私がすることはありますか？" })
    .click();
  await expect(assistant.log).toContainText("順に始まります。");
  await assistant.sources.getByRole("link", { name: "自動進行と離席" }).click();

  await expect(page).toHaveURL(/\/docs\/auto-run$/);
  await expect(assistant.log).toContainText("順に始まります。");
});

test("on an item, the example asks about that item and links to it", async ({
  factory,
  page,
}) => {
  await openScreen(page, factory.url, "タスク");
  await page.getByRole("link", { name: WAITING_TITLE }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: WAITING_TITLE }),
  ).toBeVisible();
  // 試し: 画面が落ち着いてから押す。
  if (process.env["HANG_VARIANT"] === "wait") {
    await new Promise((resolve) => {
      setTimeout(resolve, 1_000);
    });
  }
  const assistant = assistantOf(page);
  await assistant.button.click();

  await assistant.panel
    .getByRole("button", { name: "このタスクは、今どうなっていますか？" })
    .click();

  await expect(
    assistant.sources.getByRole("link", { name: /パスワード/ }),
  ).toBeVisible();
});

test("stopping keeps what arrived, and Escape closes the panel and returns to the button", async ({
  factory,
  page,
}) => {
  await openScreen(page, factory.url, "タスク");
  const assistant = assistantOf(page);
  await assistant.button.click();
  await assistant.input.fill("止まるまで考えて");
  await assistant.input.press("Enter");
  await expect(assistant.log).toContainText("考えています。");

  await assistant.panel.getByRole("button", { name: "止める" }).click();

  await expect(assistant.log).toContainText("途中で止めました。");
  await expect(assistant.log).toContainText("考えています。");
  await expect(assistant.input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(assistant.panel).toBeHidden();
  await expect(assistant.button).toBeFocused();
});

test("a diagram stays the written text until the answer ends", async ({
  factory,
  page,
}) => {
  await openScreen(page, factory.url, "タスク");
  const assistant = assistantOf(page);
  const diagram = assistant.log.getByRole("img", { name: "図", exact: true });
  await assistant.button.click();
  await assistant.input.fill("止まるまで図を描いて");
  await assistant.input.press("Enter");
  await expect(assistant.log).toContainText("A[準備] --> B[実装]");
  await expect(assistant.log.locator("code")).toBeVisible();
  await expect(diagram).toHaveCount(0);

  await assistant.panel.getByRole("button", { name: "止める" }).click();

  await expect(diagram).toHaveCount(1);
});

test("asking again starts over, clearing brings the examples back, and the button closes the panel", async ({
  factory,
  page,
}) => {
  await openScreen(page, factory.url, "タスク");
  const assistant = assistantOf(page);
  const stop = assistant.panel.getByRole("button", { name: "止める" });
  await assistant.button.click();
  await assistant.input.fill("止まるまで考えて");
  await assistant.input.press("Enter");
  await expect(assistant.log).toContainText("考えています。");
  await stop.click();

  await assistant.panel.getByRole("button", { name: "もう一度聞く" }).click();
  await expect(stop).toBeVisible();
  await expect(assistant.log).not.toContainText("途中で止めました。");
  await assistant.panel.getByRole("button", { name: "会話を消す" }).click();

  await expect(
    assistant.panel.getByRole("button", {
      name: "今、私がすることはありますか？",
    }),
  ).toBeVisible();
  await expect(assistant.input).toBeFocused();
  await assistant.button.click();
  await expect(assistant.panel).toBeHidden();
});

test("a question while another is being answered is refused", async ({
  factory,
  page,
  context,
}) => {
  await openScreen(page, factory.url, "タスク");
  const first = assistantOf(page);
  await first.button.click();
  await first.input.fill("止まるまで考えて");
  await first.input.press("Enter");
  await expect(first.log).toContainText("考えています。");
  const other = await context.newPage();
  await openScreen(other, factory.url, "タスク");
  const second = assistantOf(other);
  await second.button.click();

  await second.input.fill("今、何をすればいいですか？");
  await second.input.press("Enter");

  await expect(second.log).toContainText("ほかの質問に答えています。");
});

test("on a narrow screen, the palette opens the panel and moving closes it without losing the conversation", async ({
  factory,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, factory.url, "タスク");
  const assistant = assistantOf(page);
  await page.keyboard.press("Control+k");
  await page
    .getByRole("dialog", { name: "検索と操作" })
    .getByRole("group", { name: "操作" })
    .getByRole("option", { name: "アシスタントに聞く" })
    .click();
  await expect(assistant.input).toBeFocused();
  await assistant.input.fill("通知を受け取りたい");
  await assistant.input.press("Enter");

  await assistant.sources.getByRole("link", { name: "通知" }).click();

  await expect(page).toHaveURL(/\/docs\/notifications$/);
  await expect(assistant.panel).toBeHidden();
  await assistant.button.click();
  await expect(assistant.log).toContainText("通知は、");
});

test("on a narrow screen, a link to the shown item uncovers it, and the panel has its own close button", async ({
  factory,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, factory.url, "タスク");
  await page.getByRole("link", { name: WAITING_TITLE }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: WAITING_TITLE }),
  ).toBeVisible();
  const assistant = assistantOf(page);
  await assistant.button.click();
  await assistant.panel
    .getByRole("button", { name: "このタスクは、今どうなっていますか？" })
    .click();

  await assistant.sources.getByRole("link", { name: /パスワード/ }).click();
  await expect(assistant.panel).toBeHidden();
  await assistant.button.click();
  await assistant.panel.getByRole("button", { name: "閉じる" }).click();

  await expect(assistant.panel).toBeHidden();
  await expect(assistant.button).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the assistant uses the whole screen, and nothing behind it can be reached", async ({
    factory,
    page,
  }) => {
    await openScreen(page, factory.url, "タスク");
    const assistant = assistantOf(page);

    await assistant.button.click();

    await expect(assistant.input).toBeFocused();
    await expect
      .poll(() => assistant.panel.boundingBox())
      .toEqual({ x: 0, y: 0, width: 390, height: 844 });
    await expect(
      page.getByRole("heading", { level: 1, name: "タスク" }),
    ).toHaveCount(0);
    for (const name of ["閉じる", "送る"]) {
      const box = await assistant.panel
        .getByRole("button", { name })
        .boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBe(44);
    }
  });

  test("the question stays above the keyboard, and the screen covers behind it", async ({
    factory,
    page,
  }) => {
    await openScreen(page, factory.url, "タスク");
    const assistant = assistantOf(page);
    await assistant.button.click();
    await expect(assistant.input).toBeFocused();

    await raiseKeyboard(page);

    await expect
      .poll(async () => {
        const box = await assistant.input.boundingBox();
        return box === null ? undefined : 844 - box.y - box.height;
      })
      .toBeGreaterThan(KEYBOARD_HEIGHT);
    expect(await coversBehindKeyboard(assistant.panel)).toBe(true);
  });

  test("the end of the conversation stays in sight when the keyboard comes up", async ({
    factory,
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openScreen(page, factory.url, "タスク");
    const assistant = assistantOf(page);
    await assistant.button.click();
    for (const count of [1, 2]) {
      await assistant.input.fill("通知を受け取りたい");
      await assistant.input.press("Enter");
      await expect(assistant.sources).toHaveCount(count);
    }

    await raiseKeyboard(page);

    await expect(assistant.sources.last()).toBeInViewport({ ratio: 1 });
  });

  test("Escape closes the assistant and returns to the button", async ({
    factory,
    page,
  }) => {
    await openScreen(page, factory.url, "タスク");
    const assistant = assistantOf(page);
    await assistant.button.click();
    await expect(assistant.input).toBeFocused();

    await page.keyboard.press("Escape");

    await expect(assistant.panel).toHaveCount(0);
    await expect(assistant.button).toBeFocused();
  });
});
