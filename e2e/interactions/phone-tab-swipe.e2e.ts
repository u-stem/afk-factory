/**
 * スマホの幅で、本文を横へ払うと、隣のタブへ移ることを確かめる。移るかの境目は、tab-swipe.small.test.ts にある。
 *
 * 決まりの SSOT は docs/ui/principles.md の「タブ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { misreportBar, watchFirstMark, watchGround } from "./bar-ground";
import { drawFinger } from "./finger";
import { flow, openScreen, PHONE } from "./screen";

test.use(PHONE);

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

for (const [name, move] of [
  ["a swipe", (page: Page) => drawFinger(page, RIGHT, LEFT)],
  [
    "a press",
    (page: Page) =>
      page.getByRole("main").locator("nav a", { hasText: "品質" }).click(),
  ],
] as const) {
  test(`what a tab had chosen stays where it is as the tab opens after ${name}`, async ({
    page,
  }) => {
    await openScreen(page, "/stats/overview", "統計");
    // 隣のタブが用意されてから移る。用意した所から着くときに、中身が動いて見えないことを見る。
    await expect(page.locator('[data-tab-body="beside"]')).toHaveCSS(
      "display",
      "flow-root",
    );
    await page.evaluate(() => {
      const gaps = new Set<number>();
      Object.assign(window, { gaps });
      const look = () => {
        const chosenTile = document.querySelector(
          '[data-tab-body="shown"] [role="radio"][aria-checked="true"]',
        );
        const ground = chosenTile?.querySelector('[aria-hidden="true"]');
        if (chosenTile !== null && ground !== null && ground !== undefined) {
          gaps.add(
            Math.round(
              ground.getBoundingClientRect().x -
                chosenTile.getBoundingClientRect().x,
            ),
          );
        }
        requestAnimationFrame(look);
      };
      look();
    });

    await move(page);
    await expectTab(page, "品質");
    // 地が滑るとしたら、着いてから400msの間である。その間のコマも数える。
    await page.evaluate(async () => {
      for (let frames = 0; frames < 40; frames += 1)
        await new Promise(requestAnimationFrame);
    });

    expect(
      await page.evaluate(() =>
        "gaps" in window && window.gaps instanceof Set ? [...window.gaps] : [],
      ),
    ).toEqual([0]);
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

test("a pressed tab is marked before its body is built", async ({ page }) => {
  await openScreen(page, "/stats/overview", "統計");
  const tab = page.getByRole("main").locator("nav a", { hasText: "費用" });
  const markedFirst = await watchFirstMark(tab);

  await tab.click();

  await expect(page).toHaveURL(/\/stats\/costs/);
  expect(await markedFirst()).toBe("true");
});

test("the line stays with the finger while a pressed tab is read", async ({
  page,
}) => {
  const gate = Promise.withResolvers<void>();
  await page.route(/\/api\/.*\/log\b/, async (route) => {
    await gate.promise;
    await route.continue();
  });
  await openScreen(page, showcasePath("/items/:review/runs"), /./);
  const tab = (text: string) =>
    page.getByRole("main").locator("nav a", { hasText: text });
  const leftOf = async (target: Locator) =>
    (await target.boundingBox())?.x ?? Number.NaN;
  const line = page.getByRole("main").locator('nav a [aria-hidden="true"]');
  await tab("作業ログ").click();
  await expect
    .poll(async () => (await leftOf(line)) - (await leftOf(tab("作業ログ"))))
    .toBe(0);

  // 本文はまだ「状況」なので、下線は「状況」から、払った割合だけ寄る。
  let reached = Number.NaN;
  await drawFinger(page, RIGHT, { x: RIGHT.x - 60, y: Y }, 16, async () => {
    reached = await leftOf(line);
  });

  expect(reached).toBeGreaterThan(await leftOf(tab("状況")));
  expect(reached).toBeLessThan(await leftOf(tab("作業ログ")));
  gate.resolve();
});

test("a pressed tab is marked before it is read, and no longer when it is given up", async ({
  page,
}) => {
  const gate = Promise.withResolvers<void>();
  await page.route(/\/api\/.*\/log\b/, async (route) => {
    await gate.promise;
    await route.continue();
  });
  await openScreen(page, showcasePath("/items/:review/runs"), /./);
  const tab = (text: string) =>
    page.getByRole("main").locator("nav a", { hasText: text });
  const color = (text: string) =>
    tab(text).evaluate((element) => getComputedStyle(element).color);
  const chosenColor = await color("状況");
  // 下線が、どのタブの文字の下にあるか。
  const lineOffset = (text: string) =>
    tab(text).evaluate((element) => {
      const line = element
        .closest("nav")
        ?.querySelector('[aria-hidden="true"] > span');
      const word = element.querySelector("span");
      return Math.round(
        (line?.getBoundingClientRect().x ?? 0) -
          (word?.getBoundingClientRect().x ?? 0) -
          12,
      );
    });

  await tab("作業ログ").click();

  await expect.poll(() => color("作業ログ")).toBe(chosenColor);
  await expect.poll(() => lineOffset("作業ログ")).toBe(0);
  // 本文は、まだ「状況」のままである。
  await expect(shown(page)).toContainText("1回目");

  await tab("状況").click();
  await expect.poll(() => color("状況")).toBe(chosenColor);
  await expect.poll(() => lineOffset("状況")).toBe(0);
  gate.resolve();
});

test("a swipe from far down a tab starts the next one under the bar, without a jump", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:design-gate/runs"), /./);
  await settled(page);
  // 設計の図は、後から描かれて、下にあるものを動かす。位置を測る前に待つ。
  await expect(
    page.getByRole("img", { name: "図", exact: true }),
  ).toBeVisible();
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

test("the bars stay as they are while a swipe from far down lands", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:design-gate/runs"), /./);
  await expect(beside(page)).toHaveCount(2);
  await flow(page, 3000);
  const bar = page.getByRole("navigation", { name: "メイン" });
  await expect(bar.getByRole("link")).toHaveText(["タスク"]);
  // 縮む動きが終わるのを待つ。
  await expect(bar.getByRole("list")).toHaveCSS("width", "48px");
  // 1コマごとの、下の帯の幅と、上の帯の位置と、留まり方を覚える。
  await page.evaluate(() => {
    const places = new Set<string>();
    const holds = new Set<string>();
    Object.assign(window, { places, holds });
    const look = () => {
      const bottom = document.querySelector("[data-bottom-bar] ul");
      const header = document.querySelector("main header");
      if (bottom === null || header === null) return;
      places.add(
        `${bottom.getBoundingClientRect().width} ${header.getBoundingClientRect().top}`,
      );
      const covered = document.querySelector("[data-tab-cover]") !== null;
      holds.add(
        `${getComputedStyle(header).position}${covered ? " covered" : ""}`,
      );
      requestAnimationFrame(look);
    };
    look();
  });

  await drawFinger(page, { x: 80, y: 300 }, { x: 320, y: 300 });
  await expectTab(page, "説明");
  const header = page.getByRole("main").locator("header");
  await expect(header).toHaveCSS("position", "sticky");
  await expect(page.locator("[data-tab-cover]")).toHaveCount(0);

  const seen = (name: string) =>
    page.evaluate((key) => [...Reflect.get(window, key)], name);
  expect(await seen("places")).toHaveLength(1);
  // Safari は、ページの位置を大きく変えると、留まる帯と本文を数コマ消す。このブラウザでは起きないので、避け方だけを見る。
  expect(await seen("holds")).toEqual(["sticky", "fixed covered"]);
});

/** ページの中で、写しが重なった瞬間に、`react` を1回だけ行う。外から行うと、間に合わないことがある。 */
const onCover = (page: Page, react: "touch" | "scroll") =>
  page.evaluate((kind) => {
    const watch = new MutationObserver(() => {
      if (document.querySelector("[data-tab-cover]") === null) return;
      watch.disconnect();
      if (kind === "scroll") {
        window.scrollBy({ top: -40, behavior: "instant" });
        return;
      }
      document.querySelector('[data-tab-body="shown"]')?.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          isPrimary: true,
          pointerType: "touch",
        }),
      );
      document.body.dataset["coverAfterTouch"] = String(
        document.querySelector("[data-tab-cover]") !== null,
      );
    });
    watch.observe(document.body, { childList: true, subtree: true });
  }, react);

test("a finger that touches while the swipe lands frees what was held still", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:design-gate/runs"), /./);
  await expect(beside(page)).toHaveCount(2);
  await flow(page, 3000);
  await onCover(page, "touch");

  await drawFinger(page, { x: 80, y: 300 }, { x: 320, y: 300 });
  await expectTab(page, "説明");

  await expect(page.locator("body")).toHaveAttribute(
    "data-cover-after-touch",
    "false",
  );
});

test("a page that is moved while the swipe lands keeps that move", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:design-gate/runs"), /./);
  await expect(beside(page)).toHaveCount(2);
  await flow(page, 3000);
  const topOf = async (body: Locator) => (await body.boundingBox())?.y ?? 0;
  await onCover(page, "scroll");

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

  expect(await topOf(shown(page))).toBeCloseTo(before + 40, 0);
});

test("the small bar stays after a swipe with the tabs in sight, and is whole after a press", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:described"), /./);
  await expect(beside(page)).toHaveCount(1);
  await flow(page, 200);
  const links = page
    .getByRole("navigation", { name: "メイン" })
    .getByRole("link");
  await expect(links).toHaveText(["タスク"]);

  await drawFinger(page, RIGHT, LEFT);
  await expectTab(page, "状況");
  await expect(links).toHaveText(["タスク"]);

  await tabLink(page, "説明").click();
  await expectTab(page, "説明");
  await expect(links).toHaveText(["タスク", "統計", "メニュー"]);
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
  const decide = actions.getByRole("button", { name: "承認・やり直し" });

  // 隣の「状況」には、設計の確認がある。着くまでは、決めるボタンを浮かせない。
  await expect(beside(page).locator("[data-decision-bar]")).toHaveCount(1);
  await expect(actions.getByRole("button")).toHaveCount(1);

  await drawFinger(page, RIGHT, LEFT);
  await expectTab(page, "状況");
  await expect(decide).toBeVisible();
});

test("the button to decide does not flash as a tab is swiped away from the end of its document", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:design-gate/runs"), /./);
  const decide = page.getByRole("button", { name: "承認・やり直し" });
  await expect(decide).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("button", { name: "この設計で進める" })
    .evaluate((button) =>
      window.scrollBy({
        top: button.getBoundingClientRect().bottom - window.innerHeight / 2,
        behavior: "instant",
      }),
    );
  await expect(decide).toHaveCount(0);
  await page.evaluate(() => {
    new MutationObserver(() => {
      const row = document.querySelector("[data-floating-actions]");
      if (row?.textContent !== "") document.body.dataset["flashed"] = "";
    }).observe(document.body, { childList: true, subtree: true });
  });

  await drawFinger(page, LEFT, RIGHT);

  await expectTab(page, "説明");
  await expect(page.locator("body")).not.toHaveAttribute("data-flashed");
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
