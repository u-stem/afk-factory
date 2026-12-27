/**
 * 詳細の本文の列が、左端を一覧とそろえたまま、右へ広がることを確かめる。
 *
 * 決まりの SSOT は docs/ui/detail.md の「本文の幅」にある。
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

for (const width of [1280, 1440, 1920]) {
  test(`the detail starts where the list does, and keeps its side column in sight at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openScreen(page, "/", "作業項目");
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

test("a line of 80 characters fits in a diff on a wide screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await openScreen(page, showcasePath("/items/:ci-files/runs"), /./);
  expect(await columnWidth(page)).toBe(WIDEST);
  const code = page.locator(".diff-line-syntax-raw").first();
  await expect(code).toBeVisible();

  const { needed, scrolls } = await code.evaluate((element) => {
    element.textContent = "0".repeat(80);
    const range = document.createRange();
    range.selectNodeContents(element);
    const scroller = [...document.querySelectorAll("main *")].find(
      (candidate) =>
        candidate.contains(element) &&
        /auto|scroll/.test(getComputedStyle(candidate).overflowX),
    );
    return {
      needed: range.getBoundingClientRect().width,
      scrolls:
        scroller === undefined || scroller.scrollWidth > scroller.clientWidth,
    };
  });
  expect(needed).toBeGreaterThan(500);
  expect(scrolls).toBe(false);
});

test("a narrow screen keeps the whole width for the text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openScreen(page, showcasePath("/items/:ci-files/runs"), /./);

  expect(await headingLeft(page)).toBe(20);
  expect(await columnWidth(page)).toBe(350);
});
