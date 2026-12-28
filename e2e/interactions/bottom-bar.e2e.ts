/**
 * スマホの幅の、下の帯で、画面を移り、足し、聞き、メニューを開けることを確かめる。
 *
 * サーバーの状態は変えないので、追加のダイアログは送らずに閉じ、アシスタントには何も聞かない。
 * 決まりの SSOT は docs/ui/sidebar.md の「スマホの下の帯」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 } });

const bar = (page: Page) => page.getByRole("navigation", { name: "メイン" });
const scrollTop = (page: Page) => page.evaluate(() => window.scrollY);

test("the bar moves between the screens and marks the shown one", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");
  const items = bar(page).getByRole("link", { name: "作業項目" });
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
  await openScreen(page, "/", "作業項目");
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
  await openScreen(page, "/", "作業項目");
  await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(500);

  await bar(page).getByRole("link", { name: "作業項目" }).click();

  await expect.poll(() => scrollTop(page)).toBe(0);
});

test("adding from another screen opens the dialog over the list", async ({
  page,
}) => {
  await openScreen(page, "/stats", "統計");

  await page.getByRole("button", { name: "項目を追加" }).click();

  await expect(
    page.getByRole("dialog", { name: "作業項目を追加" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("the menu holds what the bar does not, and gives the focus back", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");
  const open = bar(page).getByRole("button", { name: "メニュー" });
  await open.click();
  const menu = page.getByRole("dialog", { name: "メニュー" });
  await expect(menu.getByRole("link", { name: "統計" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "設定" })).toBeInViewport({
    ratio: 1,
  });
  await expect(menu.getByRole("link", { name: "作業項目" })).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(open).toBeFocused();

  await open.click();
  await menu.getByRole("link", { name: "設定" }).click();
  await expect(menu).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: "設定" }),
  ).toBeFocused();
});

test("widening the window under the open menu leaves the focus on the heading", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");
  await bar(page).getByRole("button", { name: "メニュー" }).click();
  await expect(page.getByRole("dialog", { name: "メニュー" })).toBeVisible();

  await page.setViewportSize({ width: 1024, height: 768 });

  await expect(
    page.getByRole("heading", { level: 1, name: "作業項目" }),
  ).toBeFocused();
});

test("asking covers the bar, and closing gives the focus back", async ({
  page,
}) => {
  await openScreen(page, "/", "作業項目");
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
  await openScreen(page, "/", "作業項目");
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
  await openScreen(page, "/", "作業項目");

  await expect(bar(page)).toHaveCount(1);
  await expect(bar(page).getByRole("button", { name: "メニュー" })).toHaveCount(
    0,
  );
});
