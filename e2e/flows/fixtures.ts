/**
 * 画面からの書き込みのテスト(`e2e/flows/`)が使う、`test` と `expect`。
 *
 * サーバーは、状態を変えるので、テストごとに自分のものを起こす(`e2e/pipeline/fixtures.ts` の `pipelineTest`)。
 * それに、画面を開くテストの `browserErrors` を足す。ページで起きた `console.error`、`pageerror`、5xx の応答があれば、テストを失敗にする。
 */

import { watchBrowserErrors } from "@e2e/browser-errors";
import type { IsolatedServerOptions } from "@e2e/isolated-server";
import { expect, pipelineTest } from "@e2e/pipeline/fixtures";

/**
 * テストごとに自分のサーバーを起こし、ページのエラーを失敗にする `test` を作る。
 *
 * @param options サーバーの起動のしかた。
 * @returns `factory` で、起こしたサーバーを渡す `test`。`page` は、サインインした状態で開く。
 */
export function flowTest(options: IsolatedServerOptions) {
  return pipelineTest(options).extend<{ browserErrors: void }>({
    browserErrors: [
      async ({ page }, use) => {
        const found = watchBrowserErrors(page);
        await use();
        expect(found, "errors on the page").toEqual([]);
      },
      { auto: true },
    ],
  });
}

export { expect };
