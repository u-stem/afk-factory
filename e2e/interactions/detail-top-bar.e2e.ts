/**
 * 詳細の上の帯が、スクロールしても残り、見出しが隠れた後に状態とタイトルを出すことと、狭い幅で操作を「…」に移すことを確かめる。
 *
 * 帯に隠れて困るもの(目次から移った見出し、キーボードで選んだ要素)が、帯の下に入らないことも確かめる。
 * 決まりの SSOT は docs/ui/detail.md の「上の帯」と「状態の操作」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { openScreen } from "./screen";

const LONG_REPORT = "管理画面の一覧が、重くなる箇所を洗い出す";
const IN_REVIEW = "商品の一覧に、在庫の数を出す";

const bar = (page: Page) => page.locator("header:has([data-pins-header])");

async function scrollToEnd(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "instant",
    }),
  );
}

// 要素の上端が、帯の下端より、どれだけ下にあるか(px)。負なら、帯に隠れている。
async function gapUnderBar(page: Page, target: Locator): Promise<number> {
  const [barBox, box] = await Promise.all([
    bar(page).boundingBox(),
    target.boundingBox(),
  ]);
  if (barBox === null || box === null) return Number.NaN;
  return box.y - (barBox.y + barBox.height);
}

test("the bar takes over the state and the title once the heading is gone", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  await expect(bar(page)).not.toContainText(LONG_REPORT);

  await scrollToEnd(page);
  await expect(bar(page)).toContainText(`確認待ち${LONG_REPORT}`);
  await expect(bar(page).getByText(LONG_REPORT)).toBeVisible();

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(bar(page)).not.toContainText(LONG_REPORT);
});

test("the bar and the side column do not move when the page starts to scroll", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  const attributes = page.getByRole("main").locator("dl").first();
  // ファクトリーの知らせは、帯の上にあって、本文と一緒に流れる。知らせのない姿で確かめる。
  await page.addStyleTag({
    content: 'main > [role="status"] { display: none }',
  });
  // 開いたときに、本文の領域が下から現れる動きが、終わるのを待つ。
  await page
    .getByRole("main")
    .evaluate((main) =>
      Promise.all(main.getAnimations().map(({ finished }) => finished)),
    );
  const tops = async () =>
    Promise.all(
      [bar(page), attributes].map(async (target) =>
        Math.round((await target.boundingBox())?.y ?? Number.NaN),
      ),
    );
  const before = await tops();

  // 本文の領域の上の余白(8px)より少しだけ流す。余白まで流れると、帯が上がってから止まり、がくつく。
  await page.evaluate(() => window.scrollTo({ top: 6, behavior: "instant" }));
  expect(await tops()).toEqual(before);

  // 帯より上の余白と枠の角は、流れた本文を隠す枠(`PinnedFrame`)が、同じ姿に保つ。
  await expect(page.locator("[data-pinned-frame] > *")).toBeVisible();

  // 末尾では、右の欄はページの下端に押されて上がるので、帯だけを見る。
  await scrollToEnd(page);
  expect((await tops())[0]).toBe(before[0]);
});

test("the way back shrinks to its arrow while the bar shows the title", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  const back = bar(page).getByRole("link", { name: "作業項目に戻る" });
  await expect(back).toHaveText("作業項目");

  // 題が2つ並ぶと、どちらを開いているのか分からない。行き先は、Tab で移ったときのツールチップで補う。
  await scrollToEnd(page);
  await expect(back).toHaveText("");
  await bar(page).getByRole("button").first().focus();
  await page.keyboard.press("Shift+Tab");
  await expect(back).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveText("作業項目に戻る");

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(back).toHaveText("作業項目");
});

test("a heading reached from the outline stops under the bar", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );

  await page.getByRole("button", { name: "結論", exact: true }).press("Enter");

  const heading = page.getByRole("heading", { name: "結論", exact: true });
  await expect(heading).toBeFocused();
  // 帯のすぐ下に着く。離れすぎていれば、移っていない。
  await expect
    .poll(async () => {
      const gap = await gapUnderBar(page, heading);
      return gap >= 0 && gap < 24;
    })
    .toBe(true);
});

test("an element that takes focus under the bar comes out of it", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  const tab = page.getByRole("link", { name: "調査結果", exact: true });
  // タブを、帯の裏に置く。画面の中にはあるので、余白がなければ、ブラウザは動かさない。
  await tab.evaluate((element) =>
    window.scrollBy({
      top: element.getBoundingClientRect().top - 8,
      behavior: "instant",
    }),
  );
  expect(await gapUnderBar(page, tab)).toBeLessThan(0);

  await tab.focus();

  await expect.poll(() => gapUnderBar(page, tab)).toBeGreaterThanOrEqual(0);
});

test("focusing an action of the bar leaves the reader where they are", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    LONG_REPORT,
  );
  await scrollToEnd(page);
  const before = await page.evaluate(() => window.scrollY);

  await bar(page).getByRole("button", { name: "完了にする" }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();

  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

// 320px は、対応するいちばん狭い幅。名前の長い状態でも、操作の下に潜らない。
for (const [template, title, action] of [
  ["/items/:review", IN_REVIEW, "修正依頼・質問"],
  ["/items/:post-merge-failed", /./, "完了にする"],
] as const) {
  test(`the narrowest bar shows the state beside "${action}"`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 420 });
    await openScreen(page, showcasePath(template), title);
    await scrollToEnd(page);

    const state = bar(page).getByText("状態: ").locator("..");
    await expect(state).toBeVisible();
    await expect(bar(page).locator("[data-bar-title]")).toBeHidden();
    const [stateBox, actionBox] = await Promise.all([
      state.boundingBox(),
      bar(page).getByRole("button", { name: action }).boundingBox(),
    ]);
    expect((stateBox?.x ?? Number.NaN) + (stateBox?.width ?? 0)).toBeLessThan(
      actionBox?.x ?? Number.NaN,
    );
  });
}

test("a narrow bar keeps the main action and moves the rest into the menu", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, showcasePath("/items/:review"), IN_REVIEW);
  await expect(bar(page).getByRole("button")).toHaveText([
    "修正依頼・質問",
    "",
  ]);
  const menu = page.getByRole("button", { name: "その他の操作" });

  await menu.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText([
    "編集",
    "中止",
    "やり直す",
    "削除",
  ]);

  await page.getByRole("menuitem", { name: "編集" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "作業項目を編集" });
  await expect(dialog).toBeVisible();
  // ダイアログを閉じると、開く前にいた「…」へ戻る。
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
});

test.describe("while the server does not answer", () => {
  test.use({
    allowedErrors: {
      patterns: [{ text: /Failed to load resource/, url: /\/cancel$/ }],
    },
  });

  test("an action started from the menu shows on the menu that it waits", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openScreen(page, showcasePath("/items/:stopped"), /./);
    // 共有のサーバーの項目を変えないよう、要求は届けずに、待たせてから落とす。
    const answer = Promise.withResolvers<void>();
    await page.route("**/api/work-items/*/cancel", async (route) => {
      await answer.promise;
      await route.abort();
    });
    await page.getByRole("button", { name: "その他の操作" }).click();

    await page.getByRole("menuitem", { name: "中止" }).click();

    const waiting = page.getByRole("button", { name: "その他の操作 処理中" });
    await expect(waiting).toBeVisible();
    answer.resolve();
    await expect(waiting).toBeHidden();
  });
});
