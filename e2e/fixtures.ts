/**
 * e2e のテストが使う、`test` と `expect`。
 *
 * - `baseURL`: `globalSetup` が起こした、隔離したサーバーを指す。
 * - `storageState`: そのサーバーのアクセスキーを持たせる。画面は、サインインした状態で開く。
 * - `checkOverflow`: プロジェクトの設定で決める。true なら、ページ自体が横にはみ出さないことも確かめる。
 * - `page`: 終わるときに、`page.route` の差し替えを外す。
 * - `browserErrors`: どのテストにも自動で付く。ページで起きた `console.error`、`pageerror`、5xx の応答があれば、テストを失敗にする。
 * - `allowedErrors`: `browserErrors` が見逃す `console.error`。サーバーに断られる入力を、わざと送るテストだけが使う。
 *   文(`text`)と、断られた要求の URL(`url`)の両方に合うものだけを許す。関係のない要求の失敗は、見逃さない。
 *   配列を直に渡さず、`{ patterns: [...] }` で渡す。Playwright は、2つ目がオブジェクトの配列を「値と設定の組」と読むため。
 */

import { expect, test as base } from "@playwright/test";
import { signedInState } from "@tools/e2e-support/access-key";

import { type AllowedError, watchBrowserErrors } from "./browser-errors";
import { readServer } from "./server-handoff";

/** プロジェクトの設定(`use`)で決める値。 */
export type TestOptions = {
  checkOverflow: boolean;
  allowedErrors: { readonly patterns: readonly AllowedError[] };
};

type TestFixtures = {
  browserErrors: void;
};

export const test = base.extend<TestOptions & TestFixtures>({
  checkOverflow: [false, { option: true }],
  allowedErrors: [{ patterns: [] }, { option: true }],

  // oxlint-disable-next-line no-empty-pattern -- Playwright は、第1引数を分割代入で読み、使う依存を決める
  baseURL: async ({}, use) => {
    await use(readServer().url);
  },

  // oxlint-disable-next-line no-empty-pattern -- Playwright は、第1引数を分割代入で読み、使う依存を決める
  storageState: async ({}, use) => {
    const { url, accessKey } = readServer();
    await use(signedInState(url, accessKey));
  },

  // 確かめ終えた後も、`page.route` で差し替える途中の応答が残ることがある。
  // 外さずにページを閉じると、応答を読めずに、通ったテストが失敗になる。
  page: async ({ page }, use) => {
    await use(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  },

  browserErrors: [
    async ({ page, allowedErrors }, use) => {
      // 配列を直に渡すと、Playwright が組と読んで壊れる。型検査では見つからないので、ここで止める。
      if (!Array.isArray(allowedErrors.patterns)) {
        throw new Error(
          "allowedErrors must be an object of the form { patterns: [{ text, url }] }",
        );
      }
      const found = watchBrowserErrors(page, allowedErrors.patterns);
      await use();
      expect(found, "errors on the page").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
