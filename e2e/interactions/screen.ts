/**
 * 操作のテストが、画面を開くときの道具。
 */

import { expect } from "@e2e/fixtures";
import type { Locator, Page } from "@playwright/test";

// 最初の画面は、画面のコードを初めて動かすので、混んだ CI では、既定の5秒を超えることがある。
const FIRST_SCREEN_MS = 15_000;

/**
 * スマホのブラウザの設定。`test.use` に渡す。
 *
 * 幅だけを狭めても、携帯のブラウザと同じにはならない。例えば、窓の高さを読んだときに、ページの計算をやり直すかが違う。
 */
export const PHONE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
} as const;

/**
 * 画面を開き、見出し(h1)が出て、待ちの表示がなくなるまで待つ。
 *
 * 待ちの表示がなくなるのは、ルーターの読み込みが終わった後なので、この後の操作は、描き終えた画面に行う。
 *
 * @param page 開くページ。
 * @param path `baseURL` からのパス。
 * @param title 見出しの名前。
 */
export async function openScreen(
  page: Page,
  path: string,
  title: string | RegExp,
): Promise<void> {
  await page.goto(path);
  await expect(
    page.getByRole("heading", { level: 1, name: title }),
  ).toBeVisible({ timeout: FIRST_SCREEN_MS });
  await expect(
    page.getByRole("progressbar", { name: "読み込み中" }),
  ).toHaveCount(0);
}

/**
 * 指で流すように、1コマに少しずつ動かす。一度に飛ばすと、開いた直後の位置の復元と区別できない。
 *
 * @param page 開いているページ。
 * @param distance 流す長さ(px)。上へ戻すときは、負の値にする。
 */
export function flow(page: Page, distance: number): Promise<void> {
  return page.evaluate(async (total) => {
    for (let moved = 0; moved < Math.abs(total); moved += 20) {
      window.scrollBy({ top: 20 * Math.sign(total), behavior: "instant" });
      await new Promise(requestAnimationFrame);
    }
  }, distance);
}

/**
 * フォーカスのあるラジオから、矢印キーで隣を選ぶ。
 *
 * ラジオの部品は、キーが押されている間にフォーカスが移ったときだけ選ぶので、選ばれてから離す。
 *
 * @param page 開いているページ。
 * @param key 押す矢印キー。
 * @param next 選ばれるラジオ。
 */
export async function chooseWith(
  page: Page,
  key: string,
  next: Locator,
): Promise<void> {
  await page.keyboard.down(key);
  await expect(next).toBeChecked();
  await page.keyboard.up(key);
}
