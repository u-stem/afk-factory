/**
 * スマホの幅の、下の帯で、画面を移れることと、「メニュー」の先の画面から戻れることと、帯の隣から聞けることを確かめる。
 *
 * タスクの追加が、一覧の上の帯から、流した後でも開けることも確かめる。
 *
 * サーバーの状態は変えないので、追加のダイアログは送らずに閉じ、アシスタントには何も聞かない。
 * 自動進行の入切は、サーバーへ届けずに、送ったことだけを見る。
 * 決まりの SSOT は docs/ui/sidebar.md の「スマホの下の帯」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Locator, Page } from "@playwright/test";

import { barGround, misreportBar, watchGround } from "./bar-ground";
import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 } });

const bar = (page: Page) => page.getByRole("navigation", { name: "メイン" });
const scrollTop = (page: Page) => page.evaluate(() => window.scrollY);

test("the bar moves between the screens and marks the shown one", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const items = bar(page).getByRole("link", { name: "タスク" });
  const stats = bar(page).getByRole("link", { name: "統計" });
  await expect(items).toHaveAttribute("aria-current", "page");

  await stats.click();

  await expect(
    page.getByRole("heading", { level: 1, name: "統計" }),
  ).toBeFocused();
  await expect(stats).toHaveAttribute("aria-current", "page");
  await expect(items).not.toHaveAttribute("aria-current");
});

test("the mark of the shown screen slides sideways only, also from a scrolled screen", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(500);
  await misreportBar(page);
  const menu = bar(page).getByRole("link", { name: "メニュー" });

  const seen = await watchGround(page, async () => {
    await menu.click();
    await expect(menu).toHaveAttribute("aria-current", "page");
  });

  const [first] = seen;
  const last = seen.at(-1);
  expect(seen.filter(({ y }) => y !== first?.y)).toEqual([]);
  // 一度に飛ばず、間を通る。
  expect(
    seen.filter(({ x }) => x > (first?.x ?? 0) && x < (last?.x ?? 0)).length,
  ).toBeGreaterThan(0);
  const [mark, chosen] = await Promise.all([
    barGround(page).boundingBox(),
    menu.boundingBox(),
  ]);
  expect(mark?.x).toBeCloseTo(chosen?.x ?? 0, 0);
  expect(mark?.width).toBeCloseTo(chosen?.width ?? 0, 0);
});

test("the mark moves as soon as an item is pressed, before the screen is read", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  // 一覧の読み終わりを止めておく。
  const gate = Promise.withResolvers<void>();
  await page.route(/\/api\/work-items(\?|$)/, async (route) => {
    await gate.promise;
    await route.continue();
  });
  const items = bar(page).getByRole("link", { name: "タスク" });
  const stats = bar(page).getByRole("link", { name: "統計" });
  const colorOf = (link: Locator) =>
    link.evaluate((element) => getComputedStyle(element).color);
  const chosen = await colorOf(stats);

  await items.click();

  const offset = async () => {
    const [mark, item] = await Promise.all([
      barGround(page).boundingBox(),
      items.boundingBox(),
    ]);
    return Math.round((mark?.x ?? 0) - (item?.x ?? 0));
  };
  await expect.poll(offset).toBe(0);
  expect(await colorOf(items)).toBe(chosen);
  // 画面は、まだ統計のままである。読み上げには、描いている画面を伝える。
  await expect(
    page.getByRole("heading", { level: 1, name: "統計" }),
  ).toBeVisible();
  await expect(stats).toHaveAttribute("aria-current", "page");

  gate.resolve();
  await expect(items).toHaveAttribute("aria-current", "page");
});

test("the mark is drawn before the next screen is built, and never turns back", async ({
  page,
}) => {
  await openScreen(page, "/stats/overview", "統計");
  const menu = bar(page).getByRole("link", { name: "メニュー" });
  // 画面を移り始める前に、印の移ったコマが描かれたかを覚える。移り先を組み立てる間は、コマが描かれないため。
  await menu.evaluate((item) => {
    const before = getComputedStyle(item).color;
    let drawn = false;
    const look = () => {
      if (getComputedStyle(item).color === before) requestAnimationFrame(look);
      // ここは描く前に呼ばれる。描かれた後に呼ばれるまで待つ。
      else setTimeout(() => (drawn = true));
    };
    look();
    const original = history.pushState.bind(history);
    history.pushState = (...args) => {
      document.documentElement.dataset.drawnFirst = String(drawn);
      original(...args);
    };
  });

  const seen = await watchGround(page, async () => {
    await menu.click();
    await expect(menu).toHaveAttribute("aria-current", "page");
  });

  await expect(page.locator("html")).toHaveAttribute(
    "data-drawn-first",
    "true",
  );
  const places = seen.map(({ x }) => x);
  expect(places).toEqual(places.toSorted((a, b) => a - b));
});

test("the mark turns back at once when the move is given up", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "提案");
  // 一覧も、戻る先の提案も、読み終わりを止めておく。
  const gate = Promise.withResolvers<void>();
  await page.route(
    /\/api\/(work-items(\?|$)|audit-proposals)/,
    async (route) => {
      await gate.promise;
      await route.continue();
    },
  );
  const offsetTo = async (name: string) => {
    const [mark, item] = await Promise.all([
      barGround(page).boundingBox(),
      bar(page).getByRole("link", { name }).boundingBox(),
    ]);
    return Math.round((mark?.x ?? 0) - (item?.x ?? 0));
  };
  await bar(page).getByRole("link", { name: "タスク" }).click();
  await expect.poll(() => offsetTo("タスク")).toBe(0);

  await page.goBack({ waitUntil: "commit" });

  await expect.poll(() => offsetTo("統計")).toBe(0);
  gate.resolve();
  await expect(
    page.getByRole("heading", { level: 1, name: "提案" }),
  ).toBeVisible();
});

test("pressing the shown screen goes back to its top", async ({ page }) => {
  await openScreen(page, "/", "タスク");
  await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(500);

  await bar(page).getByRole("link", { name: "タスク" }).click();

  await expect.poll(() => scrollTop(page)).toBe(0);
});

test("pressing the statistics keeps the tab and the period that are open", async ({
  page,
}) => {
  await openScreen(page, "/stats/failures?period=7d", "統計");
  await page.evaluate(() => window.scrollTo({ top: 300, behavior: "instant" }));
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(200);

  await bar(page).getByRole("link", { name: "統計" }).click();

  await expect.poll(() => scrollTop(page)).toBe(0);
  await expect(page).toHaveURL(/\/stats\/failures\?period=7d$/);
});

test("the proposals belong to the statistics, and lead back to where they open", async ({
  page,
}) => {
  await openScreen(page, "/proposals", "提案");
  await expect(bar(page).getByRole("link", { name: "統計" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.getByRole("link", { name: "統計に戻る" }).click();

  await expect(page).toHaveURL(/\/stats\/quality$/);
  await expect(
    page.getByRole("link", { name: "監査の提案を見る" }),
  ).toBeFocused();
});

test("pressing the statistics on a proposal climbs to the statistics", async ({
  page,
}) => {
  await openScreen(page, "/proposals/5", /./);

  await bar(page).getByRole("link", { name: "統計" }).click();

  await expect(page).toHaveURL(/\/stats\/overview$/);
});

test("the bar holds only the ways to other screens", async ({ page }) => {
  await openScreen(page, "/", "タスク");

  await expect(bar(page).getByRole("listitem")).toHaveText([
    "タスク",
    "統計",
    "メニュー",
  ]);
});

test("adding stays in reach at the top while the list scrolls", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(500);

  const add = page.getByRole("button", { name: "タスクを追加" });
  await expect(add).toBeInViewport({ ratio: 1 });
  await add.click();

  await expect(
    page.getByRole("dialog", { name: "タスクを追加" }),
  ).toBeVisible();
});

test("the menu is a screen that leads to what the bar does not hold", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const menu = bar(page).getByRole("link", { name: "メニュー" });
  const main = page.getByRole("main");

  await menu.click();

  await expect(
    page.getByRole("heading", { level: 1, name: "メニュー" }),
  ).toBeFocused();
  await expect(menu).toHaveAttribute("aria-current", "page");
  // 操作も行き先も、サイドバーと同じ順に並ぶ。
  await expect(main.locator("li > a, li > button")).toHaveText([
    "離席する",
    "自動進行",
    "点検",
    /afktory$/,
    /ブログ$/,
    /ストア$/,
    "プロダクトを追加",
    "ドキュメント",
    "設定",
  ]);
});

test("a screen behind the menu keeps the menu marked and leads back to it", async ({
  page,
}) => {
  await openScreen(page, "/menu", "メニュー");
  const menu = bar(page).getByRole("link", { name: "メニュー" });
  const settings = page.getByRole("main").getByRole("link", { name: "設定" });
  await settings.click();
  await expect(
    page.getByRole("heading", { level: 1, name: "設定" }),
  ).toBeFocused();
  await expect(menu).toHaveAttribute("aria-current", "page");

  await page.getByRole("link", { name: "メニューに戻る" }).click();

  await expect(page).toHaveURL(/\/menu$/);
  await expect(settings).toBeFocused();
});

test("pressing the menu on a screen behind it climbs to the menu", async ({
  page,
}) => {
  await openScreen(page, "/scheduled-checks", "点検");

  await bar(page).getByRole("link", { name: "メニュー" }).click();

  await expect(page).toHaveURL(/\/menu$/);
});

for (const [path, title, row] of [
  ["/scheduled-checks", "点検", "点検"],
  ["/settings", "設定", "設定"],
  ["/docs", "概要", "ドキュメント"],
  ["/products/:store", "ストア", "ストア"],
] as const) {
  test(`${title} opened directly climbs to its row of the menu`, async ({
    page,
  }) => {
    await openScreen(
      page,
      path.includes(":") ? showcasePath(path) : path,
      title,
    );
    // 流しても、指の届く所に残る。
    await page.evaluate(() =>
      window.scrollTo({ top: 600, behavior: "instant" }),
    );
    const back = page.getByRole("link", { name: "メニューに戻る" });
    await expect(back).toBeInViewport({ ratio: 1 });

    await back.click();

    await expect(page).toHaveURL(/\/menu$/);
    await expect(
      page.getByRole("main").getByRole("link", { name: row, exact: true }),
    ).toBeFocused();
  });
}

test("the menu switches the automatic run", async ({ page }) => {
  await openScreen(page, "/menu", "メニュー");
  const autoRun = page.getByRole("switch", { name: "自動進行" });
  const before = (await autoRun.getAttribute("aria-checked")) === "true";
  // 共有のサーバーの設定を変えないよう、要求は届けずに答える。
  const sent = Promise.withResolvers<unknown>();
  await page.route("**/api/factory/settings", async (route) => {
    sent.resolve(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });

  await autoRun.click();

  expect(await sent.promise).toEqual({ autoRun: !before });
});

test("the menu opens the search", async ({ page }) => {
  await openScreen(page, "/menu", "メニュー");

  await page.getByRole("button", { name: "検索と操作" }).click();

  const field = page.getByRole("dialog").getByRole("combobox");
  await expect(field).toBeFocused();
  // 案内の文が、欄に収まる短さであること。
  await expect(field).toHaveAttribute("placeholder", "検索");
});

test("asking covers the bar, and closing gives the focus back", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const ask = page.getByRole("button", { name: "アシスタントに聞く" });
  await ask.click();
  const panel = page.getByRole("dialog", { name: "アシスタント" });
  await expect(panel.getByRole("textbox", { name: "質問" })).toBeFocused();
  await expect(bar(page)).toBeHidden();

  await page.keyboard.press("Escape");

  await expect(panel).toHaveCount(0);
  await expect(ask).toBeFocused();
});

test("the end of a screen comes out above the bar", async ({ page }) => {
  await openScreen(page, "/", "タスク");
  await page.evaluate(() =>
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "instant",
    }),
  );
  const last = page.getByRole("main").getByRole("link").last();
  await expect(last).toBeInViewport({ ratio: 1 });

  const lastBox = await last.boundingBox();
  const barBox = await bar(page).getByRole("list").boundingBox();
  expect((lastBox?.y ?? 0) + (lastBox?.height ?? 0)).toBeLessThan(
    barBox?.y ?? 0,
  );
});

test("a wide screen keeps the sidebar instead", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openScreen(page, "/", "タスク");

  await expect(bar(page)).toHaveCount(1);
  await expect(bar(page).getByRole("link", { name: "メニュー" })).toHaveCount(
    0,
  );
  await bar(page).getByRole("link", { name: "設定" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "設定" }),
  ).toBeFocused();
  await expect(page.getByRole("link", { name: "メニューに戻る" })).toHaveCount(
    0,
  );
});
