/**
 * どの画面も、本文が真ん中にあり、見出しの左端がそろうことと、詳細の本文の列が広がることを確かめる。
 *
 * 右の欄が窓の右端に寄っても、目次が右下のアシスタントのボタンに重ならないことも確かめる。
 * 決まりの SSOT は docs/ui/principles.md の「画面の枠」と、docs/ui/detail.md の「本文の幅」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { openScreen } from "./screen";

// 本文の列の、いちばん広い幅(px)。
const WIDEST = 664;

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

async function headingLeft(page: Page): Promise<number> {
  return (await heading(page).boundingBox())?.x ?? Number.NaN;
}

// 本文の列の幅。見出しは、列の幅いっぱいに置かれる。
async function columnWidth(page: Page): Promise<number> {
  return (await heading(page).boundingBox())?.width ?? Number.NaN;
}

const SCREENS = [
  ["/", "タスク"],
  ["/history", "履歴"],
  ["/stats", "統計"],
  ["/proposals", "改善案"],
  ["/scheduled-checks", "定期の確認"],
  ["/settings", "設定"],
] as const;

for (const width of [1280, 1920]) {
  test(`every screen sits in the middle and starts at the same place at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const lefts: number[] = [];
    for (const [path, title] of SCREENS) {
      await openScreen(page, path, title);
      const main = await page.getByRole("main").boundingBox();
      const box = await page.locator("[data-page-heading]").boundingBox();
      const left = (box?.x ?? 0) - (main?.x ?? 0);
      const right = (main?.width ?? 0) - left - (box?.width ?? 0);
      // 見出しの行は、枠の幅いっぱいに置かれる。スクロールバーの分だけ、差が出ることがある。
      expect(Math.abs(left - right), path).toBeLessThanOrEqual(2);
      lefts.push(Math.round(await headingLeft(page)));
    }

    expect(new Set(lefts).size).toBe(1);
  });
}

for (const width of [1280, 1440, 1920]) {
  test(`the detail starts where the list does, and keeps its side column in sight at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openScreen(page, "/", "タスク");
    const listLeft = await headingLeft(page);

    await openScreen(page, showcasePath("/items/:ci-files/runs"), /./);

    expect(await headingLeft(page)).toBe(listLeft);
    const column = await columnWidth(page);
    // 一覧と同じ枠の中に収めていたときの幅。
    expect(column).toBeGreaterThan(504);
    expect(column).toBeLessThanOrEqual(WIDEST);
    // 右の欄との間も、窓の右の余白も、詰めない。
    const main = await page.getByRole("main").boundingBox();
    const side = await page
      .getByRole("main")
      .locator("dl")
      .first()
      .boundingBox();
    expect(side?.x).toBeGreaterThan(listLeft + column + 40);
    expect((side?.x ?? 0) + (side?.width ?? 0)).toBeLessThanOrEqual(
      (main?.x ?? 0) + (main?.width ?? 0) - 48,
    );
  });
}

// 行番号の欄は、桁が増えると広がる。見本の差分は、行番号が2桁である。
test("a line of 80 characters fits in a diff on a wide screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await openScreen(page, showcasePath("/items/:ci-files/runs"), /./);
  expect(await columnWidth(page)).toBe(WIDEST);
  const code = page.locator(".diff-line-syntax-raw").first();
  await expect(code).toBeVisible();

  // 1行の桁数を替えて、差分の箱が横に流れるかを見る。
  const scrollsWith = (columns: number) =>
    code.evaluate((element, count) => {
      element.textContent = "0".repeat(count);
      const box = element.closest(".diff-table-scroll-container");
      return box === null ? null : box.scrollWidth > box.clientWidth;
    }, columns);
  expect(await scrollsWith(80)).toBe(false);
  // 測り方が効いていること。長い行なら、流れる。
  expect(await scrollsWith(120)).toBe(true);
});

test("a long outline ends above the assistant's button", async ({ page }) => {
  // 目次が欄の中で流れる、背の低い窓。
  await page.setViewportSize({ width: 1280, height: 560 });
  await openScreen(
    page,
    showcasePath("/items/:investigation-long/result"),
    /./,
  );
  // 欄の中で流れるのは、名前と並びを囲む箱である。
  const outline = page
    .getByRole("navigation", { name: "目次" })
    .locator("xpath=..");
  const assistant = page.getByRole("button", { name: "アシスタントに聞く" });
  await expect(outline).toBeVisible();

  // 見出しが流れて、右の欄が帯の下に留まった姿で比べる。
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: "instant" }));

  const outlineBox = await outline.boundingBox();
  const assistantBox = await assistant.boundingBox();
  expect((outlineBox?.y ?? 0) + (outlineBox?.height ?? 0)).toBeLessThan(
    assistantBox?.y ?? 0,
  );
});

test("a narrow screen keeps the whole width for the text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, showcasePath("/items/:ci-files/runs"), /./);

  expect(await headingLeft(page)).toBe(20);
  expect(await columnWidth(page)).toBe(350);
});
