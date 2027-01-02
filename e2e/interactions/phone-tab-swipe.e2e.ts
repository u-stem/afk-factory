/**
 * スマホの幅で、本文を横へ払うと、隣のタブへ移ることを確かめる。移るかの境目は、tab-swipe.small.test.ts にある。
 *
 * 決まりの SSOT は docs/ui/principles.md の「タブ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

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

// 開いた直後に、画面全体が下からせり上がる動きが、終わるのを待つ。
const settled = (page: Page) =>
  expect
    .poll(() =>
      page.getByRole("main").evaluate((main) => main.getAnimations().length),
    )
    .toBe(0);

// 隣に用意している本文。画面には見えない。
const beside = (page: Page) => page.locator('[data-tab-body="beside"]');
const shown = (page: Page) => page.locator('[data-tab-body="shown"]');

test("the next tab comes in beside the finger, and the page stays until it lifts", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), /./);
  await expect(beside(page)).toHaveCount(1);

  await drawFinger(page, RIGHT, LEFT, 16, async () => {
    const box = await beside(page).boundingBox();
    // 幅 390px の画面の右端から、指が動いた分だけ入っている。
    expect(box?.x).toBeGreaterThan(150);
    expect(box?.x).toBeLessThan(260);
    await expect(beside(page)).toBeVisible();
    await expect(page).not.toHaveURL(/\/runs$/);
  });

  await expectTab(page, "状況");
});

test("the name of the tab lights up when the finger lifts, before the tab is read", async ({
  page,
}) => {
  // ログの読み終わりを止めておく。先に読んだものも、使えない。
  const gate = Promise.withResolvers<void>();
  await page.route(/\/api\/.*\/log\b/, async (route) => {
    await gate.promise;
    await route.continue();
  });
  await openScreen(page, showcasePath("/items/:review/runs"), /./);
  const name = (text: string) =>
    page.getByRole("main").locator("nav a", { hasText: text });
  const color = (text: string) =>
    name(text).evaluate((element) => getComputedStyle(element).color);
  const chosenColor = await color("状況");

  await drawFinger(page, RIGHT, LEFT);

  await expect.poll(() => color("作業ログ")).toBe(chosenColor);
  // 本文は、まだ「状況」のままである。
  await expect(shown(page)).toContainText("1回目");
  gate.resolve();
  await expectTab(page, "作業ログ");
});

test("a swipe from far down a tab starts the next one under the bar, without a jump", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:design-gate/runs"), /./);
  await settled(page);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(1000);
  await expect(beside(page)).toHaveCount(2);
  const topOf = async (body: Locator) => (await body.boundingBox())?.y ?? 0;

  let before = 0;
  await drawFinger(
    page,
    { x: 80, y: 300 },
    { x: 320, y: 300 },
    16,
    async () => {
      before = await topOf(beside(page).first());
    },
  );
  await expectTab(page, "説明");

  const header = await page.getByRole("main").locator("header").boundingBox();
  expect(before).toBeCloseTo((header?.y ?? 0) + (header?.height ?? 0), 0);
  expect(await topOf(shown(page))).toBeCloseTo(before, 0);
});

const tabLink = (page: Page, name: string) =>
  page.getByRole("main").locator("nav a", { hasText: name });
const colorOf = (link: Locator) =>
  link.evaluate((element) => getComputedStyle(element).color);

test("a short swipe that goes back leaves the tab in sight", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), /./);
  await settled(page);
  await expect(beside(page)).toHaveCount(1);
  const before = await shown(page).boundingBox();

  await drawFinger(page, RIGHT, { x: 280, y: Y }, 40);
  await page.waitForTimeout(400);

  expect(await shown(page).boundingBox()).toEqual(before);
  await expect(beside(page)).toBeHidden();
});

test("pressing the tab that a swipe left lights up that tab again", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), /./);
  const lit = await colorOf(tabLink(page, "説明"));
  await drawFinger(page, RIGHT, LEFT);
  await expectTab(page, "状況");

  await tabLink(page, "説明").click();
  await expectTab(page, "説明");

  await expect.poll(() => colorOf(tabLink(page, "説明"))).toBe(lit);
  await expect.poll(() => colorOf(tabLink(page, "状況"))).not.toBe(lit);
});

// 指を離した直後、滑っている間に、ほかの操作をする。
for (const [name, press, tab] of [
  ["the tab that it opens", "状況", "状況"],
  ["another tab", "作業ログ", "作業ログ"],
  ["the tab that it leaves", "説明", "説明"],
] as const) {
  test(`pressing ${name} during the slide opens what was pressed`, async ({
    page,
  }) => {
    await openScreen(page, showcasePath("/items/:review"), /./);
    await expect(beside(page)).toHaveCount(1);
    // 離したのと同じ処理の中で押す。外から押すと、滑り終わった後になることがある。
    await page.evaluate((text) => {
      window.addEventListener(
        "pointerup",
        () =>
          [...document.querySelectorAll<HTMLElement>("main nav a")]
            .find((link) => link.textContent === text)
            ?.click(),
        { once: true },
      );
    }, press);

    await drawFinger(page, RIGHT, LEFT);
    await page.waitForTimeout(700);

    await expectTab(page, tab);
    await expect(shown(page)).toBeVisible();
    await expect(shown(page)).toContainText(/\S/);
  });
}

test("going back during the slide leaves the screen", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openScreen(page, "/", "タスク");
  await page
    .getByRole("main")
    .locator(`a[href^="${showcasePath("/items/:review")}"]`)
    .first()
    .click();
  await expectTab(page, "説明");
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    window.addEventListener("pointerup", () => window.history.back(), {
      once: true,
    });
  });

  await drawFinger(page, RIGHT, LEFT);
  await page.waitForTimeout(700);

  await expect(
    page.getByRole("heading", { level: 1, name: "タスク" }),
  ).toBeVisible();
});

test("going back while the page moves up after the slide leaves the screen", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  await page
    .getByRole("main")
    .locator(`a[href^="${showcasePath("/items/:design-gate")}"]`)
    .first()
    .click();
  await expectTab(page, "状況");
  await page.waitForTimeout(700);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(beside(page)).toHaveCount(2);
  // 戻る先を読むのを遅らせ、ページを流すのと同時に「戻る」を押す。
  await page.route("**/api/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.evaluate(() => {
    const original = window.scrollTo.bind(window);
    window.scrollTo = (options?: ScrollToOptions | number) => {
      if (typeof options !== "object") return;
      original(options);
      window.scrollTo = original;
      window.history.back();
    };
  });

  await drawFinger(page, LEFT, RIGHT);

  await expect(
    page.getByRole("heading", { level: 1, name: "タスク" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("a swipe on a wide touch screen also starts the next tab at its top", async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 500 });
  await openScreen(page, "/stats/overview", "統計");
  await settled(page);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(300);

  await drawFinger(page, { x: 700, y: 250 }, { x: 350, y: 250 });
  await expectTab(page, "品質");

  // 上の帯は留まらないので、窓の上端にそろう。
  await expect
    .poll(async () => (await shown(page).boundingBox())?.y)
    .toBeCloseTo(0, 0);
});

test("the log is read before its tab opens", async ({ page }) => {
  const read = page.waitForResponse((response) =>
    /\/log\b/.test(response.url()),
  );
  await openScreen(page, showcasePath("/items/:review/runs"), /./);
  await read;

  await drawFinger(page, RIGHT, LEFT, 16, async () => {
    await expect(beside(page).last()).toContainText(/\S/);
  });

  await expectTab(page, "作業ログ");
});

test("a tab that is only prepared changes nothing around it", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:design-gate"), /./);
  const actions = page.getByRole("region", { name: "このタスクの操作" });
  await expect(actions).toBeVisible();

  // 隣の「状況」には、決める操作の帯がある。出ていれば、浮かせた操作を隠す。
  await expect(beside(page).locator("[data-decision-bar]")).toHaveCount(1);

  await expect(actions).toBeVisible();
  await expect(
    page.getByRole("button", { name: "この設計で進める" }),
  ).toHaveCount(0);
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
