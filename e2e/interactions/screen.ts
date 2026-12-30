/**
 * 操作のテストが、画面を開くときの道具。
 */

import { expect } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

// 最初の画面は、画面のコードを初めて動かすので、混んだ CI では、既定の5秒を超えることがある。
const FIRST_SCREEN_MS = 15_000;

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
