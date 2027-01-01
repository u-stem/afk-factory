/**
 * スマホの幅の、画面の切り替わりの動きを確かめる。向きの決め方は、screen-transition.small.test.ts にある。
 *
 * 決まりの SSOT は docs/ui/principles.md の「スマホの画面の切り替わり」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

const PHONE = { width: 390, height: 844 };

type Recorded = {
  /** 始まった切り替わりの種類。始まった順に並べる。 */
  readonly types: readonly string[];
  /** 切り替わりの動きのうち、終わりの姿を保たないものの数。 */
  readonly loose: number;
};

declare global {
  interface Window {
    screenMoves: { types: string[]; loose: number };
  }
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.addInitScript(() => {
    window.screenMoves = { types: [], loose: 0 };
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (options) => {
      const transition = start(options);
      window.screenMoves.types.push(...(transition.types ?? ["none"]));
      void transition.ready.then(
        () => {
          window.screenMoves.loose += document
            .getAnimations()
            .filter(({ effect }) => {
              const moves =
                effect instanceof KeyframeEffect &&
                effect.pseudoElement?.startsWith("::view-transition") === true;
              return moves && effect.getTiming().fill !== "both";
            }).length;
        },
        () => undefined,
      );
      return transition;
    };
  });
});

const recorded = (page: Page): Promise<Recorded> =>
  page.evaluate(() => window.screenMoves);

const task = (page: Page) =>
  page
    .getByRole("main")
    .locator(`a[href^="${showcasePath("/items/:awaiting-children")}"]`)
    .first();

const taskHeading = (page: Page) =>
  page.getByRole("heading", {
    level: 1,
    name: "商品のページに、お客さんのレビューを出す",
  });

const bar = (page: Page) => page.getByRole("navigation", { name: "メイン" });

test("a task comes in over the list, and going back takes it away", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");

  await task(page).click();
  await expect(taskHeading(page)).toBeFocused();
  await page.getByRole("link", { name: "タスクに戻る" }).click();
  await expect(task(page)).toBeFocused();

  expect((await recorded(page)).types).toEqual([
    "screen-forward",
    "screen-back",
  ]);
});

test("no screen jumps back for a moment when the move ends", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");

  await task(page).click();
  await expect(taskHeading(page)).toBeFocused();
  await page.goBack();
  await expect(task(page)).toBeFocused();

  // 終わりの姿を保たないと、外れるまでの1コマだけ、前の画面が元の位置に見える。
  expect((await recorded(page)).loose).toBe(0);
});

test("the items of the bar and the tabs of a screen change in place", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:merged"), /./);
  await page.getByRole("link", { name: "作業ログ" }).click();
  await expect(page).toHaveURL(/\/log$/);
  await bar(page).getByRole("link", { name: "メニュー" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "メニュー" }),
  ).toBeVisible();
  await bar(page).getByRole("link", { name: "統計" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "統計" }),
  ).toBeVisible();

  expect((await recorded(page)).types).toEqual([]);
});

test("a swipe back is left to the browser", async ({ page }) => {
  await openScreen(page, "/", "タスク");
  await task(page).click();
  await expect(taskHeading(page)).toBeFocused();
  // 端からのスワイプでは、ブラウザが自分で画面を動かし、そのことを知らせに書く。
  await page.evaluate(() =>
    Object.defineProperty(PopStateEvent.prototype, "hasUAVisualTransition", {
      get: () => true,
    }),
  );

  await page.goBack();
  await expect(task(page)).toBeFocused();

  expect((await recorded(page)).types).toEqual(["screen-forward"]);
});

test("a reload on the way does not bring the screen in again", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  // ルーターは、読み直しでは切り替わりを始めない。版を上げて変わったときに、気づくためのテストである。
  // 動きが始まってから、画面が描き替わるまでの間に、自動の読み直しを始める。
  // 読み直しの答えでは題を変え、その描き替えまで待てるようにする。
  const changed = "読み直した題";
  let reads = 0;
  await page.route(/\/api\/work-items\/[^/]+$/, async (route) => {
    reads += 1;
    if (reads === 1) return route.continue();
    const response = await route.fetch();
    const item: Record<string, unknown> = await response.json();
    return route.fulfill({ response, json: { ...item, title: changed } });
  });
  await page.evaluate(() => {
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (options) => {
      document.startViewTransition = start;
      const transition = start(options);
      document.dispatchEvent(new Event("visibilitychange"));
      return transition;
    };
  });

  await task(page).click();
  await expect(
    page.getByRole("heading", { level: 1, name: changed }),
  ).toBeVisible();

  expect((await recorded(page)).types).toEqual(["screen-forward"]);
});

for (const [name, prepare] of [
  [
    "a wide screen",
    (page: Page) => page.setViewportSize({ width: 1280, height: 800 }),
  ],
  [
    "a system set to reduce motion",
    (page: Page) => page.emulateMedia({ reducedMotion: "reduce" }),
  ],
] as const) {
  test(`nothing moves on ${name}`, async ({ page }) => {
    await prepare(page);
    await openScreen(page, "/", "タスク");

    await task(page).click();
    await expect(taskHeading(page)).toBeFocused();

    expect((await recorded(page)).types).toEqual([]);
  });
}

test("a dialog that closes on the way does not ride on the move", async ({
  page,
}) => {
  await openScreen(page, "/menu", "メニュー");
  await page.getByRole("button", { name: "検索と操作" }).click();
  await page.keyboard.type("点検");
  // 移る先の読み込みを遅らせ、その間にダイアログを閉じ終わらせる。閉じ終わっていても、動かさない。
  await page.route(/\/api\/scheduled-checks/, async (route) => {
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await route.continue();
  });

  await page.getByRole("option", { name: /^点検/ }).first().click();
  await expect(
    page.getByRole("heading", { level: 1, name: "点検" }),
  ).toBeVisible();

  expect((await recorded(page)).types).toEqual([]);
});
