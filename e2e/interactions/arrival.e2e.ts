/**
 * 画面を移った後に着く位置と、フォーカスを受ける要素を確かめる。
 *
 * 進んだときは、着いた画面の先頭から読み始められること、戻ったときは、開いたリンクから続けられることである。
 * 決まりの SSOT は docs/ui/principles.md の「画面を移ったときのフォーカス」と、docs/ui/detail.md の「作業ログのタブ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const PARENT = "商品のページに、お客さんのレビューを出す";
const CHILD = "レビューの表と、読む API を足す";
const TO_LAST_STATEMENT = "エージェントが最後に書いた文を作業ログで読む";

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

const scrollToTop = (page: Page) =>
  page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));

// 最後の文が、帯のすぐ下にあること。低い画面でだけ、文の上端が、画面の上端まで運ばれる。
// 幅を持たせるのは、アプリを開いたときに、本文の領域が 8px 上がりながら現れるため。途中で位置を測ると、その分だけ帯に近づく。
async function expectLastStatementUnderBar(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const [bar, last] = await Promise.all([
        page.locator("header:has([data-pins-header])").boundingBox(),
        page.locator("[data-log-entry]").last().boundingBox(),
      ]);
      if (bar === null || last === null) return false;
      const gap = Math.round(last.y - bar.y - bar.height);
      return gap >= 0 && gap <= 8;
    })
    .toBe(true);
}

// 画面が出てから、ルーターが着いたことを記録するまでの、短い間に次へ移る。遅いマシンでは、人の操作もこの間に入る。
// `targets` のリンクを、上から順に、現れた瞬間に押す。ページの中で押すのは、この間に確実に入れるため。
async function pressEachAsSoonAsShown(
  page: Page,
  targets: readonly string[],
): Promise<void> {
  await page.addInitScript((hrefs) => {
    const rest = [...hrefs];
    let pressed: HTMLElement | undefined;
    const watch = new MutationObserver(() => {
      // 押したリンクのある画面が残っている間は、次を探さない。同じ行き先の、その画面のタブを押してしまうため。
      if (pressed?.isConnected === true) return;
      const link = document.querySelector<HTMLElement>(
        `main a[href^="${rest[0]}"]`,
      );
      if (link === null) return;
      rest.shift();
      if (rest.length === 0) watch.disconnect();
      pressed = link;
      link.focus();
      link.click();
    });
    watch.observe(document, { childList: true, subtree: true });
  }, targets);
}

async function pressParentAsSoonAsShown(page: Page): Promise<void> {
  await pressEachAsSoonAsShown(page, [
    showcasePath("/items/:awaiting-children"),
  ]);
  await page.goto(showcasePath("/items/:awaiting-children-child-1"));
}

test("leaving a screen for the one before it, before it has settled, still moves the focus", async ({
  page,
}) => {
  // サブタスクを開き、親へ、またサブタスクへ、続けて移る。着いたと記録されるパスは、開いたときと同じになる。
  await pressEachAsSoonAsShown(page, [
    showcasePath("/items/:awaiting-children"),
    showcasePath("/items/:awaiting-children-child-1"),
  ]);

  await page.goto(showcasePath("/items/:awaiting-children-child-1"));

  await expect(
    page.getByRole("link", { name: `${PARENT}に戻る` }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: CHILD }),
  ).toBeFocused();
});

test("a link pressed before the opened screen has settled still moves the focus", async ({
  page,
}) => {
  await pressParentAsSoonAsShown(page);

  await expect(
    page.getByRole("heading", { level: 1, name: PARENT }),
  ).toBeFocused();
});

test("a link pressed before the opened screen has settled still leads back to it", async ({
  page,
}) => {
  await pressParentAsSoonAsShown(page);
  await expect(
    page.getByRole("heading", { level: 1, name: PARENT }),
  ).toBeVisible();

  await expect(
    page.getByRole("link", { name: `${CHILD}に戻る` }),
  ).toBeVisible();
});

test("the link to the parent opens it from the top, and going back returns to the link", async ({
  page,
}) => {
  // サブタスクの並びが、画面の外にある高さにする。
  await page.setViewportSize({ width: 1280, height: 320 });
  await openScreen(
    page,
    showcasePath("/items/:awaiting-children-child-1"),
    CHILD,
  );
  const toParent = page
    .getByRole("link", { name: new RegExp(`^親 AFK-\\d+ ${PARENT}`) })
    .first();

  await toParent.press("Enter");
  const heading = page.getByRole("heading", { level: 1, name: PARENT });
  await expect(heading).toBeFocused();
  expect(await scrollY(page)).toBe(0);

  await page.goBack();
  await expect(
    page.getByRole("heading", { level: 1, name: CHILD }),
  ).toBeVisible();
  await expect(toParent).toBeFocused();
});

test("going back to the parent returns to the row of the child", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 320 });
  await openScreen(
    page,
    showcasePath("/items/:awaiting-children/runs"),
    PARENT,
  );
  const row = page.getByRole("link", { name: new RegExp(CHILD) });

  await row.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: CHILD }),
  ).toBeFocused();
  await page.goBack();

  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
});

test("the last statement of the work log stays in place after the link, going forward, a reload and opening the URL", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1280, height: 240 });
  await openScreen(page, showcasePath("/items/:no-change-done/runs"), /./);
  const link = page.getByRole("link", { name: TO_LAST_STATEMENT }).first();
  await link.click();

  // フォーカスは、選んだタブが受ける。受けても、ページは動かない。
  const tab = page.getByRole("link", { name: "作業ログ", exact: true });
  await expect(tab).toBeFocused();
  await expectLastStatementUnderBar(page);

  // ルーターは、離れたときの位置を覚えて、戻す。先頭へ動かしてから離れ、戻された位置に負けないことを確かめる。
  await scrollToTop(page);
  await page.goBack();
  await expect(link).toBeVisible();
  await page.goForward();
  await expect(tab).toBeFocused();
  await expectLastStatementUnderBar(page);

  await scrollToTop(page);
  await page.reload();
  await expectLastStatementUnderBar(page);

  await scrollToTop(page);
  await page.getByRole("link", { name: "説明", exact: true }).click();
  await expect(page).not.toHaveURL(/\/log/);
  await page.goBack();
  await expectLastStatementUnderBar(page);

  const opened = await context.newPage();
  await opened.setViewportSize({ width: 1280, height: 240 });
  await opened.goto(page.url());
  await expect(opened.getByRole("heading", { level: 1 })).toBeVisible();
  await expectLastStatementUnderBar(opened);
});

test("going back to the last statement returns to the link that was opened", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 240 });
  const origin = showcasePath("/items/:merged").split("/").at(-1) ?? "";
  // 作業ログと、別のタスクへのリンクを、両方持つ見本はない。応答に、元のタスクを足す。
  await page.route(/\/api\/work-items\/[^/]+$/, async (route) => {
    const response = await route.fetch();
    const item: Record<string, unknown> = await response.json();
    await route.fulfill({
      response,
      json:
        item["id"] === origin
          ? item
          : { ...item, originItem: { id: origin, number: 1, title: "元" } },
    });
  });
  await openScreen(
    page,
    `${showcasePath("/items/:no-change-done/log")}?at=last`,
    /./,
  );
  const link = page
    .getByRole("main")
    .getByRole("link", { name: /^元のタスク AFK-1\b/ });

  await link.press("Enter");
  await expect(page).toHaveURL(new RegExp(origin));
  await expect(link).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.goBack();

  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
});
