/**
 * スマホの下の帯が、本文を下へ流すと、今いる画面の丸に縮み、上へ少し戻すと元に戻ることを確かめる。
 *
 * 縮んでいる間に、詳細の操作が帯の高さへ降りることと、縮めない場合も確かめる。
 * どこで切り替えるかの細かい値は、`bar-shrink.small.test.ts` が確かめる。
 * 決まりの SSOT は docs/ui/sidebar.md の「流している間の帯」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 } });

const LONG_RESULT = "/items/:investigation-long/result";

const bar = (page: Page) => page.getByRole("navigation", { name: "メイン" });
const link = (page: Page, name: string) =>
  bar(page).getByRole("link", { name });
const ask = (page: Page) =>
  page.getByRole("button", { name: "アシスタントに聞く" });
const actions = (page: Page) =>
  page.getByRole("region", { name: "このタスクの操作" });
const scrollTop = (page: Page) => page.evaluate(() => window.scrollY);

/** 指で流すように、1コマに少しずつ動かす。一度に飛ばすと、開いた直後の位置の復元と区別できない。 */
const flow = (page: Page, distance: number) =>
  page.evaluate(async (total) => {
    for (let moved = 0; moved < Math.abs(total); moved += 20) {
      window.scrollBy({ top: 20 * Math.sign(total), behavior: "instant" });
      await new Promise(requestAnimationFrame);
    }
  }, distance);

/** 縮んでいれば、今いる画面の項目だけが残る。 */
async function expectSmall(page: Page, shown: string): Promise<void> {
  await expect(bar(page).getByRole("link")).toHaveText([shown]);
}

const expectWide = (page: Page) =>
  expect(bar(page).getByRole("link")).toHaveText([
    "タスク",
    "統計",
    "メニュー",
  ]);

test("the bar shrinks to the shown screen on the way down, and is back after a short way up", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  await expectWide(page);

  await flow(page, 300);
  await expectSmall(page, "統計");
  const list = bar(page).getByRole("list");
  // 指で押せる大きさ(44px 以上)の丸になる。
  await expect
    .poll(async () => {
      const box = await list.boundingBox();
      return [box?.width, box?.height];
    })
    .toEqual([48, 48]);

  await flow(page, -40);
  await expectWide(page);
});

test("pressing the small bar opens it and stays where one reads", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  await flow(page, 400);
  await expectSmall(page, "タスク");
  const before = await scrollTop(page);

  await link(page, "タスク").click();

  await expectWide(page);
  expect(await scrollTop(page)).toBe(before);
  await link(page, "統計").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "統計" }),
  ).toBeFocused();
});

test("another tab and another screen start with the whole bar", async ({
  page,
}) => {
  await openScreen(page, showcasePath(LONG_RESULT), /./);
  await flow(page, 300);
  await expectSmall(page, "タスク");
  // タブの並びが見える所まで戻すと、帯も元に戻る。並びを押す代わりに、移る。
  await page
    .getByRole("main")
    .getByRole("link", { name: "説明" })
    .evaluate((tab: HTMLElement) => tab.click());
  await expectWide(page);

  await openScreen(page, "/", "タスク");
  await flow(page, 400);
  await expectSmall(page, "タスク");
  await page.getByRole("main").locator('a[href^="/items/"]').nth(8).click();
  await expect(page).toHaveURL(/\/items\//);
  await expectWide(page);

  // 戻ると、流した位置へ戻る。人が流したのではないので、縮めない。
  await page.goBack();
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(300);
  await expectWide(page);
});

for (const width of [390, 375, 320]) {
  test(`the action of a task comes down beside the small bar at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openScreen(page, showcasePath("/items/:screened/runs"), /./);
    const action = actions(page).getByRole("button", {
      name: "修正依頼・質問",
    });
    await expect(action).toBeVisible();

    await flow(page, 300);
    await expectSmall(page, "タスク");

    // 帯の丸、見えている操作、質問のボタンが、左から順に、重ならずに並ぶ。
    const gaps = async () => {
      const buttons = await actions(page)
        .getByRole("button")
        .filter({ visible: true })
        .all();
      const boxes = await Promise.all(
        [bar(page).getByRole("list"), ...buttons, ask(page)].map((part) =>
          part.boundingBox(),
        ),
      );
      const middles = boxes.map((box) =>
        Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2),
      );
      return {
        oneRow: Math.max(...middles) - Math.min(...middles) <= 1,
        apart: boxes.slice(1).every((box, i) => {
          const left = boxes[i];
          return (box?.x ?? 0) >= (left?.x ?? 0) + (left?.width ?? 0);
        }),
      };
    };
    await expect.poll(gaps).toEqual({ oneRow: true, apart: true });
  });
}

test("the bar stays whole while a section waits for a decision", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:requirements-gate/runs"), /./);
  await expect(
    page.getByRole("button", { name: "この要件で進める" }),
  ).toBeInViewport({ ratio: 1 });

  await flow(page, 300);

  await expect.poll(() => scrollTop(page)).toBeGreaterThan(200);
  await expectWide(page);
});

test("the keyboard opens the small bar, and the bar stays whole under it", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  await flow(page, 300);
  await expectSmall(page, "統計");

  // 質問のボタンから戻ると、縮んだ帯の項目に着く。
  await ask(page).focus();
  await page.keyboard.press("Shift+Tab");

  await expect(link(page, "統計")).toBeFocused();
  await expectWide(page);
  await flow(page, 200);
  await expectWide(page);
});
