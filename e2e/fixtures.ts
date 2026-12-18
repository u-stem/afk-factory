/**
 * e2e のテストが使う、`test` と `expect`。
 *
 * - `baseURL`: `globalSetup` が起こした、隔離したサーバーを指す。
 * - `checkOverflow`: プロジェクトの設定で決める。true なら、ページ自体が横にはみ出さないことも確かめる。
 * - `browserErrors`: どのテストにも自動で付く。ページで起きた `console.error`、`pageerror`、5xx の応答があれば、テストを失敗にする。
 * - `allowedErrors`: `browserErrors` が見逃す `console.error` の文。サーバーに断られる入力を、わざと送るテストだけが使う。
 */

import { expect, test as base } from "@playwright/test";

import { readServer } from "./server-handoff";

/** プロジェクトの設定(`use`)で決める値。 */
export type TestOptions = {
  checkOverflow: boolean;
  allowedErrors: readonly RegExp[];
};

type TestFixtures = {
  browserErrors: void;
};

export const test = base.extend<TestOptions & TestFixtures>({
  checkOverflow: [false, { option: true }],
  allowedErrors: [[], { option: true }],

  // oxlint-disable-next-line no-empty-pattern -- Playwright は、第1引数を分割代入で読み、使う依存を決める
  baseURL: async ({}, use) => {
    await use(readServer().url);
  },

  browserErrors: [
    async ({ page, allowedErrors }, use) => {
      const found: string[] = [];
      page.on("console", (message) => {
        if (
          message.type() === "error" &&
          !allowedErrors.some((allowed) => allowed.test(message.text()))
        ) {
          found.push(`console.error: ${message.text()}`);
        }
      });
      page.on("pageerror", (error) => {
        found.push(`pageerror: ${error.message}`);
      });
      // 中断した要求(`requestfailed`)は、応答がないので数えない。
      page.on("response", (response) => {
        if (response.status() >= 500) {
          found.push(`${response.status()} ${response.url()}`);
        }
      });
      await use();
      expect(found, "errors on the page").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
