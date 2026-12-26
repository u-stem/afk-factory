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
  await expect(
    bar(page).getByRole("button", { name: "完了にする" }),
  ).toBeInViewport();

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(bar(page)).not.toContainText(LONG_REPORT);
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
  await expect.poll(() => gapUnderBar(page, heading)).toBeGreaterThanOrEqual(0);
  expect(await gapUnderBar(page, heading)).toBeLessThan(24);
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
