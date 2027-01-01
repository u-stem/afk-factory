/**
 * スマホの下の帯の、選ばれた地の動きを確かめる。
 *
 * 決まりの SSOT は docs/ui/sidebar.md の「スマホの下の帯」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";
import type { Page } from "@playwright/test";

import { drawFinger } from "./finger";
import { openScreen } from "./screen";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

// 帯の中の、選ばれた地。アイコンも読み上げから外れるが、`svg` である。
const GROUND = '[data-bottom-bar] span[aria-hidden="true"]';

// iPhone の Safari は、スクロールの位置が変わる間、画面に固定した要素の位置を、ずれた値で答えることがある。
// Chromium では起きないので、帯の中の要素の位置を、答えるたびに違う値にして、まねる。
const misreportBar = (page: Page) =>
  page.evaluate(() => {
    // oxlint-disable-next-line typescript/unbound-method -- 下の関数が、呼ばれた要素を `this` に渡して呼ぶため
    const original = Element.prototype.getBoundingClientRect;
    let asked = 0;
    Element.prototype.getBoundingClientRect = function () {
      const box = original.call(this);
      if (this.closest("[data-bottom-bar]") === null) return box;
      asked += 1;
      return new DOMRect(box.x, box.y + asked * 40, box.width, box.height);
    };
  });

// 地の、縦のずれ(px)の大きさの最大。`move` の間と、地が滑り終わるまで、1コマごとに見る。
async function largestDrop(page: Page, move: () => Promise<void>) {
  const watched = page.evaluate(async (ground) => {
    let largest = 0;
    const until = performance.now() + 1500;
    while (performance.now() < until) {
      const element = document.querySelector(ground);
      if (element !== null) {
        const { m42 } = new DOMMatrix(getComputedStyle(element).transform);
        largest = Math.max(largest, Math.abs(m42));
      }
      await new Promise(requestAnimationFrame);
    }
    return largest;
  }, GROUND);
  await move();
  return await watched;
}

test("the highlight stays in the bar when a swipe opens the next tab", async ({
  page,
}) => {
  await openScreen(page, showcasePath("/items/:review"), /./);
  await misreportBar(page);

  const drop = await largestDrop(page, () =>
    drawFinger(page, { x: 320, y: 560 }, { x: 80, y: 560 }),
  );

  await expect(page).toHaveURL(/\/runs$/);
  expect(drop).toBe(0);
});

test("the highlight slides sideways to the chosen screen", async ({ page }) => {
  await openScreen(page, "/", "タスク");
  await misreportBar(page);
  const stats = page.locator("[data-bottom-bar]").getByRole("link", {
    name: "統計",
  });

  const drop = await largestDrop(page, () => stats.click());

  expect(drop).toBe(0);
  const [ground, chosen] = await Promise.all([
    page.locator(GROUND).boundingBox(),
    stats.boundingBox(),
  ]);
  expect(ground?.x).toBeCloseTo(chosen?.x ?? 0, 0);
  expect(ground?.width).toBeCloseTo(chosen?.width ?? 0, 0);
});
