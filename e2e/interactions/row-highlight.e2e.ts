/**
 * 行の地が淡く光るのは、開いている間に自動で入った行だけであることを確かめる。
 *
 * 画面を開いたとき、履歴に並べるものを選び直したとき、「さらに表示」を押したときは、光らせない。
 * 光は1秒ほどで消えるので、描画のたびに、光っている行を覚えておく。
 * 決まりの SSOT は docs/ui/list.md の「変わったことの見せ方」にある。
 */

import { expect, test } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

import type { WorkItemList, WorkItemSummary } from "@/shared/api-types";

import { openScreen } from "./screen";

declare global {
  interface Window {
    litRows: Set<string>;
  }
}

// 光り終えるまでの長さ(`ROW_HIGHLIGHT_FADE` の 1.5秒)より、少し長く見る。
const FADE_MS = 1700;

// 描き始めから、光った行のリンクを覚える。
async function watchLitRows(page: Page) {
  await page.addInitScript(() => {
    window.litRows = new Set();
    const look = () => {
      for (const ground of document.querySelectorAll(
        '[data-slot="row-highlight"]',
      )) {
        if (Number(getComputedStyle(ground).opacity) < 0.05) continue;
        const link = ground.closest("li")?.querySelector("a");
        window.litRows.add(link?.getAttribute("href") ?? "");
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

async function litRowsAfterFade(page: Page): Promise<readonly string[]> {
  await page.waitForTimeout(FADE_MS);
  return page.evaluate(() => {
    const lit = [...window.litRows];
    window.litRows.clear();
    return lit;
  });
}

const rows = (page: Page) => page.getByRole("main").getByRole("listitem");

// 終わっていないタスクを、`visible` が答える分だけにする。残った元の Issue も出さない。
async function keepUnfinished(page: Page, visible: () => number) {
  await page.route(
    ({ pathname }) => pathname === "/api/work-items",
    async (route) => {
      const response = await route.fetch();
      const body: WorkItemList = await response.json();
      const items = body.items.slice(0, visible());
      await route.fulfill({ response, json: { ...body, items } });
    },
  );
  await page.route(/\/api\/work-items\/leftover-issues$/, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
}

test("moving to a list with nothing in progress lights no finished row", async ({
  page,
}) => {
  await watchLitRows(page);
  await keepUnfinished(page, () => 0);
  await openScreen(page, "/", "タスク");
  await expect(rows(page).first()).toBeVisible();
  expect(await litRowsAfterFade(page)).toEqual([]);

  await page.getByRole("link", { name: "統計" }).first().click();
  await expect(
    page.getByRole("heading", { level: 1, name: "統計" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "タスク", exact: true }).first().click();
  await expect(rows(page).first()).toBeVisible();

  expect(await litRowsAfterFade(page)).toEqual([]);
});

test("a row that comes in while the list is open lights up, and only that row", async ({
  page,
}) => {
  let visible = 0;
  await watchLitRows(page);
  await keepUnfinished(page, () => visible);
  await openScreen(page, "/", "タスク");
  await expect(rows(page).first()).toBeVisible();
  const before = await rows(page).count();
  await litRowsAfterFade(page);

  visible = 1;
  await expect(rows(page)).toHaveCount(before + 1);

  expect(await litRowsAfterFade(page)).toHaveLength(1);
});

test("choosing what the history lists lights no row", async ({ page }) => {
  await watchLitRows(page);
  await openScreen(page, "/history", "履歴");
  await expect(rows(page).first()).toBeVisible();
  const before = await rows(page).count();

  await page.getByRole("button", { name: /^フィルター/ }).click();
  await page.getByRole("menuitemradio", { name: "すべて" }).click();
  // 行が増えなければ、光る行もないので、増えたことを確かめておく。
  await expect(rows(page).nth(before)).toBeVisible();

  expect(await litRowsAfterFade(page)).toEqual([]);
});

test("clearing the filter of the list lights no row", async ({ page }) => {
  const filter = JSON.stringify([{ field: "kind", values: ["bug"] }]);
  await watchLitRows(page);
  await openScreen(page, `/?filter=${encodeURIComponent(filter)}`, "タスク");
  await expect(rows(page).first()).toBeVisible();
  const before = await rows(page).count();

  await page.getByRole("button", { name: "クリア" }).click();
  await expect(rows(page).nth(before)).toBeVisible();

  expect(await litRowsAfterFade(page)).toEqual([]);
});

test("showing more of the history lights no row", async ({ page }) => {
  // 「さらに表示」を出すため、最初に読む分を、少なく見せる。
  await page.route(
    ({ pathname }) => pathname.endsWith("/finished-works"),
    async (route) => {
      const response = await route.fetch();
      const body: { works: WorkItemSummary[]; hasMore: boolean } =
        await response.json();
      const first = /[?&]limit=50(&|$)/.test(route.request().url());
      await route.fulfill({
        response,
        json: first ? { works: body.works.slice(0, 5), hasMore: true } : body,
      });
    },
  );
  await watchLitRows(page);
  await openScreen(page, "/history", "履歴");
  await expect(rows(page)).toHaveCount(5);

  await page.getByRole("button", { name: "さらに表示" }).click();
  await expect(rows(page).nth(5)).toBeVisible();

  expect(await litRowsAfterFade(page)).toEqual([]);
});
