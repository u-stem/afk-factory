/** スマホの下の帯とタブの、選ばれた印の動きを見る道具。 */

import { expect } from "@e2e/fixtures";
import type { Locator, Page } from "@playwright/test";

// 帯の中の、選ばれた地。項目も `li` だが、読み上げから外れるのは地だけである。
const GROUND = '[data-bottom-bar] li[aria-hidden="true"]';

// 滑り終わるまで(400ms)より長く見るための、コマの数。
const FRAMES_AFTER = 40;

/** 選ばれた地。 */
export const barGround = (page: Page) => page.locator(GROUND);

/**
 * iPhone の Safari が、画面に固定した要素の位置を、ずれた値で答えるのをまねる。
 *
 * Safari は、スクロールの位置が変わる間に、ずれた値を答えることがある。Chromium では起きない。
 * 帯の中の要素の `getBoundingClientRect` が、答えるたびに違う値になる。
 */
export async function misreportBar(page: Page): Promise<void> {
  await page.evaluate(() => {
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
}

/**
 * 画面を移り始める前に、選ばれた色になったコマが描かれたかを、見張り始める。
 *
 * 移り先を組み立てる間は、画面が描き直されない。先に描かれていないと、印が遅れて見える。
 *
 * @param item これから押すリンク。
 * @returns 移り始めたときに描かれていたかを読む関数。まだ移り始めていなければ undefined。
 */
export async function watchFirstMark(
  item: Locator,
): Promise<() => Promise<string | undefined>> {
  await item.evaluate((element) => {
    const before = getComputedStyle(element).color;
    let drawn = false;
    const look = () => {
      if (getComputedStyle(element).color === before) {
        requestAnimationFrame(look);
      } else {
        // ここは描く前に呼ばれる。描かれた後に呼ばれるまで待つ。
        setTimeout(() => (drawn = true));
      }
    };
    look();
    // 履歴に足す移り方も、置き換える移り方も見る。覚えるのは、初めの1回だけである。
    for (const kind of ["pushState", "replaceState"] as const) {
      const original = history[kind].bind(history);
      history[kind] = (...args) => {
        document.documentElement.dataset.markedFirst ??= String(drawn);
        original(...args);
      };
    }
  });
  return () =>
    item.page().evaluate(() => document.documentElement.dataset.markedFirst);
}

/**
 * `move` で画面を移り、着いて滑り終わるまでの、地の位置を1コマごとに記録する。
 *
 * @param page 開いているページ。
 * @param move 画面を移り、着くまで待つ操作。
 * @returns 帯の左上からの位置(px)。1つ以上ある。
 */
export async function watchGround(
  page: Page,
  move: () => Promise<void>,
): Promise<readonly { readonly x: number; readonly y: number }[]> {
  const watched = await page.evaluateHandle((ground) => {
    const seen: { x: number; y: number }[] = [];
    let on = true;
    const step = () => {
      if (!on) return;
      // `misreportBar` が変えない読み方で、本当の位置を読む。
      const box = document.querySelector(ground)?.getClientRects()[0];
      const bar = document
        .querySelector("[data-bottom-bar]")
        ?.getClientRects()[0];
      if (box !== undefined && bar !== undefined) {
        seen.push({ x: box.x - bar.x, y: box.y - bar.y });
      }
      requestAnimationFrame(step);
    };
    step();
    return {
      seen,
      stop: () => {
        on = false;
      },
    };
  }, GROUND);
  await move();
  const count = () => watched.evaluate(({ seen }) => seen.length);
  const arrived = await count();
  await expect.poll(count).toBeGreaterThan(arrived + FRAMES_AFTER);
  return await watched.evaluate(({ seen, stop }) => {
    stop();
    return seen;
  });
}
