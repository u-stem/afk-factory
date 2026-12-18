/**
 * 操作のテストが、画面を開くときの道具。
 */

import { expect } from "@e2e/fixtures";
import type { Page } from "@playwright/test";

/**
 * 画面を開き、見出し(h1)が出るまで待つ。
 *
 * 見出しは、ルーターの読み込みが終わった後にしか出ないので、この後の操作は、描き終えた画面に行う。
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
  ).toBeVisible();
}
