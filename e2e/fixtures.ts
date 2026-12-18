/**
 * e2e のテストが使う、`test` と `expect`。
 *
 * - `server`: 隔離したサーバーを、ワーカーごとに1つ起動する。`baseURL` はこのサーバーを指す。
 * - `browserErrors`: どのテストにも自動で付く。ページで起きた `console.error`、`pageerror`、5xx の応答があれば、テストを失敗にする。
 */

import { expect, test as base } from "@playwright/test";

import { type IsolatedServer, startIsolatedServer } from "./isolated-server";

type TestFixtures = {
  browserErrors: void;
};

type WorkerFixtures = {
  server: IsolatedServer;
};

export const test = base.extend<TestFixtures, WorkerFixtures>({
  server: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright は、第1引数を分割代入で読み、使う依存を決める
    async ({}, use) => {
      const server = await startIsolatedServer();
      try {
        await use(server);
      } finally {
        await server.stop();
      }
    },
    { scope: "worker" },
  ],

  baseURL: async ({ server }, use) => {
    await use(server.url);
  },

  browserErrors: [
    async ({ page }, use) => {
      const found: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") {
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
