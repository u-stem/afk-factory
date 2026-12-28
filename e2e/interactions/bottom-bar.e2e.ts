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
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 } });

const bar = (page: Page) => page.getByRole("navigation", { name: "メイン" });
const scrollTop = (page: Page) => page.evaluate(() => window.scrollY);

test("the bar moves between the screens and marks the shown one", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  const items = bar(page).getByRole("link", { name: "タスク" });
  const proposals = bar(page).getByRole("link", { name: "改善案" });
  await expect(items).toHaveAttribute("aria-current", "page");

  await proposals.click();

  await expect(
    page.getByRole("heading", { level: 1, name: "改善案" }),
  ).toBeFocused();
  await expect(proposals).toHaveAttribute("aria-current", "page");
  await expect(items).not.toHaveAttribute("aria-current");
});

test("the mark of the shown screen slides inside the bar, also from a scrolled screen", async ({
  page,
}) => {
  await openScreen(page, "/", "タスク");
  await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(500);
  // 選ばれた地の上端を、動き終わるまで1フレームずつ記録する。
  const tops = bar(page).evaluate(
    (element) =>
      new Promise<number[]>((resolve) => {
        const seen: number[] = [];
        const start = performance.now();
        const step = () => {
          const mark = element.querySelector("a[aria-current] > span");
          if (mark !== null) seen.push(mark.getBoundingClientRect().top);
          if (performance.now() - start < 900) requestAnimationFrame(step);
          else resolve(seen);
        };
        step();
      }),
  );

  await bar(page).getByRole("link", { name: "改善案" }).click();

  const seen = await tops;
  expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(8);
});

test("pressing the shown screen goes back to its top", async ({ page }) => {
  await openScreen(page, "/", "タスク");
  await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(500);

  await bar(page).getByRole("link", { name: "タスク" }).click();

  await expect.poll(() => scrollTop(page)).toBe(0);
});

test("the bar holds only the ways to other screens", async ({ page }) => {
  await openScreen(page, "/", "タスク");

  await expect(bar(page).getByRole("listitem")).toHaveText([
    "タスク",
    "改善案",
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
  for (const name of ["統計", "定期の確認", "ストア", "設定", "ドキュメント"]) {
    await expect(main.getByRole("link", { name })).toBeVisible();
  }
  await expect(main.getByRole("link", { name: "タスク" })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "離席する" })).toBeVisible();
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
  await openScreen(page, "/stats/pull-requests", "統計");

  await bar(page).getByRole("link", { name: "メニュー" }).click();

  await expect(page).toHaveURL(/\/menu$/);
});

for (const [path, title, row] of [
  ["/stats/pull-requests", "統計", "統計"],
  ["/scheduled-checks", "定期の確認", "定期の確認"],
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
