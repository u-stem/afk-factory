/** 下から出る面(`BottomSheet`)を、指の代わりにマウスで引く。 */

import { expect } from "@e2e/fixtures";
import type { Locator, Page } from "@playwright/test";

/**
 * 面がせり上がり終えるのを待つ。
 *
 * @param sheet 面。
 * @returns 収まった面の上端の位置(px)。
 */
export async function settledTop(sheet: Locator): Promise<number> {
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const before = last;
      last = (await sheet.boundingBox())?.y ?? Number.NaN;
      return last - before;
    })
    .toBe(0);
  return last;
}

/**
 * 面の見出しをつかんで、下へ引いて離す。
 *
 * せり上がる動きの間は位置が変わるので、収まるのを待ってからつかむ。
 * 離す前に、面が付いてくるのを待つ。動かしてから描かれる前に離すと、引いたとみなされないためである。
 *
 * @param sheet 面。
 * @param title 面の見出しの文。
 * @param distance 引く長さ(px)。
 */
export async function pullSheet(
  page: Page,
  sheet: Locator,
  title: string,
  distance: number,
): Promise<void> {
  const last = await settledTop(sheet);
  const box = await sheet.getByText(title, { exact: true }).boundingBox();
  if (box === null) throw new Error("The title of the sheet has no box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + distance, { steps: 8 });
  await expect
    .poll(async () => (await sheet.boundingBox())?.y)
    .toBeGreaterThan(last + distance / 2);
  // 払った速さで閉じないよう、止めてから離す。
  await page.waitForTimeout(200);
  await page.mouse.up();
}
