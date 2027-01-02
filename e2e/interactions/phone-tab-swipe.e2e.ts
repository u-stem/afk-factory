/**
 * スマホの幅で、本文を横へ払うと、隣のタブへ移ることを確かめる。移るかの境目は、tab-swipe.small.test.ts にある。
 *
 * 決まりの SSOT は docs/ui/principles.md の「タブ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { misreportBar, watchGround } from "./bar-ground";
import { drawFinger } from "./finger";
import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const Y = 560;
const LEFT = { x: 80, y: Y };
const RIGHT = { x: 320, y: Y };

const chosen = (page: Page) =>
  page.getByRole("main").locator('nav a[aria-current="page"]');

// 移っている間は、前のタブと着くタブの両方が選ばれて見えるので、1つになるまで待つ。
const expectTab = (page: Page, name: string) =>
  expect(chosen(page)).toHaveText([name]);

test("a swipe to the left opens the next tab, and to the right the one before", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), /./);
  await expectTab(page, "説明");

  await drawFinger(page, RIGHT, LEFT);
  await expectTab(page, "状況");
  await expect(page).toHaveURL(/\/runs$/);

  await drawFinger(page, LEFT, RIGHT);
  await expectTab(page, "説明");
});

for (const [name, move] of [
  ["swiping", (page: Page, _tab: string) => drawFinger(page, RIGHT, LEFT)],
  [
    "pressing",
    (page: Page, tab: string) =>
      page.getByRole("main").getByRole("link", { name: tab }).click(),
  ],
] as const) {
  test(`one step back leaves a task after ${name} through its tabs`, async ({
    page,
  }) => {
    // 詳細が右から重なる動きの間は、指が画面に届かないので、動かさずに移る。
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openScreen(page, "/", "タスク");
    await page
      .getByRole("main")
      .locator(`a[href^="${showcasePath("/items/:review")}"]`)
      .first()
      .click();
    await expectTab(page, "説明");
    await move(page, "状況");
    await expectTab(page, "状況");
    await move(page, "作業ログ");
    await expectTab(page, "作業ログ");

    await page.goBack();

    await expect(
      page.getByRole("heading", { level: 1, name: "タスク" }),
    ).toBeVisible();
  });
}

test("the mark in the bottom bar stays where it is during a swipe", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), /./);
  await misreportBar(page);

  const seen = await watchGround(page, async () => {
    await drawFinger(page, RIGHT, LEFT);
    await expectTab(page, "状況");
  });

  const [first] = seen;
  expect(seen.filter(({ x, y }) => x !== first?.x || y !== first.y)).toEqual(
    [],
  );
});

test("a swipe from far down a tab shows the next one from its top at once", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await openScreen(page, showcasePath("/items/:review"), /./);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  // 本文が替わった、その描画での位置を残す。後から先頭へ戻すと、iPhone では、見出しがちらつき、下の帯の地が降ってくる。
  // 着くタブの印は、本文より先に付く。前のタブの印は、本文と同時に外れる。
  await page.evaluate(() => {
    const { dataset } = document.documentElement;
    const tabs = document.querySelector("main nav");
    if (tabs === null) throw new Error("no tabs");
    new MutationObserver(() => {
      const [chosen, ...others] = tabs.querySelectorAll("[aria-current]");
      if (others.length > 0 || chosen?.textContent !== "状況") return;
      dataset["arrivedAt"] ??= String(window.scrollY);
    }).observe(tabs, { subtree: true, attributeFilter: ["aria-current"] });
  });

  await drawFinger(page, { x: 320, y: 300 }, { x: 80, y: 300 });
  await expectTab(page, "状況");

  await expect(page.locator("html")).toHaveAttribute("data-arrived-at", "0");
});

test("the last tab stays when there is nothing after it", async ({ page }) => {
  await openScreen(page, "/stats/failures", "統計");

  await drawFinger(page, RIGHT, LEFT);
  await page.waitForTimeout(400);

  await expectTab(page, "失敗");
});

for (const [name, from, to] of [
  ["a small move", RIGHT, { x: 270, y: Y }],
  ["a scroll", { x: 300, y: 620 }, { x: 280, y: 320 }],
  ["a move from the left edge", { x: 8, y: Y }, { x: 260, y: Y }],
  ["a move above the tabs", { x: 320, y: 120 }, { x: 80, y: 120 }],
] as const) {
  test(`${name} leaves the tab as it is`, async ({ page }) => {
    await openScreen(page, "/stats/quality", "統計");

    await drawFinger(page, from, to, 40);
    await page.waitForTimeout(400);

    await expectTab(page, "品質");
  });
}

test.describe("on a long result", () => {
  test.beforeEach(({ page }) =>
    openScreen(
      page,
      showcasePath("/items/:investigation-long/result"),
      "管理画面の一覧が、重くなる箇所を洗い出す",
    ),
  );

  test("a swipe over a wide table scrolls the table instead", async ({
    page,
  }) => {
    const table = page
      .getByRole("region", { name: "表" })
      .filter({ hasText: "12-21 16:21" });
    await table.evaluate((element) =>
      element.scrollIntoView({ block: "center", behavior: "instant" }),
    );

    await drawFinger(page, { x: 300, y: 420 }, { x: 90, y: 420 });

    await expect
      .poll(() => table.evaluate((element) => element.scrollLeft))
      .toBeGreaterThan(50);
    await expectTab(page, "調査結果");
  });

  test("a move on the bar that stays at the top leaves the tab as it is", async ({
    page,
  }) => {
    await page.evaluate(() =>
      window.scrollTo({ top: 600, behavior: "instant" }),
    );
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);

    await drawFinger(page, { x: 300, y: 64 }, { x: 90, y: 64 });
    await page.waitForTimeout(400);

    await expectTab(page, "調査結果");
  });
});

test("the tab that a swipe opens takes the focus, and shows it from the next key on", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");

  await drawFinger(page, RIGHT, LEFT);
  await expectTab(page, "品質");
  await expect(chosen(page)).toBeFocused();
  // 輪は、文字の周りの面の影として描く。
  const face = chosen(page).locator("span").first();
  await expect(face).not.toHaveCSS("box-shadow", / 3px/);

  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(chosen(page)).toBeFocused();
  await expect(face).toHaveCSS("box-shadow", / 3px/);
});

test("a swipe opens the next tab without moving the body when motion is reduced", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openScreen(page, "/stats/overview", "統計");

  await drawFinger(page, RIGHT, LEFT);

  await expectTab(page, "品質");
});
