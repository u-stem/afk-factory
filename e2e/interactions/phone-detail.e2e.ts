/**
 * スマホの幅の詳細で、項目と操作が、指の届く所にまとまることを確かめる。
 *
 * 主な操作は下の帯の上に浮かび、ほかの操作は「…」に、属性の一覧は下から出る面にある。
 * 決まりの SSOT は docs/ui/detail.md の「スマホの幅の詳細」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 } });

const IN_REVIEW = "商品の一覧に、在庫の数を出す";
const WAITS_FOR_REQUIREMENTS = "注文の確認メールに、配達の予定日を載せる";

const actions = (page: Page) =>
  page.getByRole("region", { name: "このタスクの操作" });
const more = (page: Page) => page.getByRole("button", { name: "その他の操作" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "項目" });

// 面の見出しをつかんで、下へ引く。せり上がる動きの間は位置が変わるので、収まるのを待ってからつかむ。
async function pullSheet(page: Page, distance: number): Promise<void> {
  const top = async () => (await sheet(page).boundingBox())?.y ?? Number.NaN;
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const before = last;
      last = await top();
      return last - before;
    })
    .toBe(0);
  const title = await sheet(page)
    .getByText("項目", { exact: true })
    .boundingBox();
  if (title === null) throw new Error("The title of the sheet has no box");
  const x = title.x + title.width / 2;
  const y = title.y + title.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + distance, { steps: 8 });
  // 面は、指に付いて動く。
  await expect.poll(top).toBeGreaterThan(last + distance / 2);
  // 払った速さで閉じないよう、止めてから離す。
  await page.waitForTimeout(200);
  await page.mouse.up();
}

test("the main action floats above the bar, and the others are in the menu", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), IN_REVIEW);

  await expect(actions(page).getByRole("button")).toHaveText([
    "",
    "修正依頼・質問",
  ]);
  // 下の帯は、詳細でも残る。
  const bar = page.locator("[data-bottom-bar]");
  await expect(bar.getByRole("link", { name: "タスク" })).toBeVisible();
  const [actionsBox, barBox] = await Promise.all([
    actions(page).boundingBox(),
    bar.getByRole("list").boundingBox(),
  ]);
  expect((actionsBox?.y ?? 0) + (actionsBox?.height ?? 0)).toBeLessThan(
    barBox?.y ?? 0,
  );

  await more(page).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "編集",
    "中止",
    "やり直す",
    "削除",
  ]);
  await page.keyboard.press("Escape");

  await actions(page).getByRole("button", { name: "修正依頼・質問" }).click();
  await expect(
    page.getByRole("dialog").getByRole("textbox").first(),
  ).toBeFocused();
});

test("the facts open in a sheet that a pull down closes", async ({ page }) => {
  await openScreen(page, showcasePath("/items/:review"), IN_REVIEW);
  const open = actions(page).getByRole("button", { name: "項目を見る" });
  await expect(page.getByText("登録日時")).toHaveCount(0);

  await open.click();
  await expect(sheet(page)).toBeFocused();
  await expect(sheet(page).getByText("登録日時")).toBeVisible();

  await pullSheet(page, 200);
  await expect(sheet(page)).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("a short pull leaves the sheet open, and Escape closes it", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), IN_REVIEW);
  await actions(page).getByRole("button", { name: "項目を見る" }).click();

  await pullSheet(page, 40);
  await expect(sheet(page)).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
});

test("the facts move to the menu while there is something to decide", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:requirements-gate/runs"),
    WAITS_FOR_REQUIREMENTS,
  );
  await expect(
    page.getByRole("button", { name: "この要件で進める" }),
  ).toBeVisible();
  await expect(actions(page)).toBeHidden();

  await more(page).click();
  await page.getByRole("menuitem", { name: "項目を見る" }).click();
  await expect(sheet(page).getByText("登録日時")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more(page)).toBeFocused();
});

test("the end of the page stays above the floating actions", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    "管理画面の一覧が、重くなる箇所を洗い出す",
  );
  await page.evaluate(() =>
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "instant",
    }),
  );
  const [bottom, actionsBox] = await Promise.all([
    page.evaluate(() => {
      const main = document.querySelector("main");
      if (main === null) return Number.NaN;
      const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
      let lowest = 0;
      while (texts.nextNode() !== null) {
        const range = document.createRange();
        range.selectNodeContents(texts.currentNode);
        for (const rect of range.getClientRects()) {
          lowest = Math.max(lowest, rect.bottom);
        }
      }
      return lowest;
    }),
    actions(page).boundingBox(),
  ]);
  expect(bottom).toBeLessThan(actionsBox?.y ?? 0);
});

// 320px は、対応するいちばん狭い幅。名前の長い操作でも、画面からはみ出さない。
test("the longest action fits the narrowest screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openScreen(page, showcasePath("/items/:review"), IN_REVIEW);

  const box = await actions(page).boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
});
