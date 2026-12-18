/**
 * パイプラインのテスト(`e2e/pipeline/`)が使う、`test` と `expect`。
 *
 * ブラウザは開かない。サーバーの API を直に呼ぶので、`e2e/fixtures.ts` の `browserErrors`(ページを要する)は付けない。
 * そのため、`@playwright/test` から直に読む。ほかのテストは、`@e2e/fixtures` から読む。
 *
 * サーバーは、共有のものを使わず、テストごとに自分のものを起こして、終わりに片付ける(`factory`)。
 * テストが、サーバーの状態を変えるため。片付けは、外へ出ようとした通信があれば、テストを失敗にする。
 */

import {
  type IsolatedServer,
  type IsolatedServerOptions,
  startIsolatedServer,
} from "@e2e/isolated-server";
import { expect, test as base } from "@playwright/test";

/** サーバーの起動と片付けに許す時間。見本のあるサーバーより、gitleaks と origin の用意の分、長い。 */
const SERVER_SETUP_MS = 60_000;

/**
 * テストごとに、自分のサーバーを起こす `test` を作る。
 *
 * @param options サーバーの起動のしかた。パイプラインのテストは、見本を書かずに、着手する。
 * @returns `factory` で、起こしたサーバーを渡す `test`。
 */
export function pipelineTest(options: IsolatedServerOptions) {
  return base.extend<{ factory: IsolatedServer }>({
    factory: [
      // oxlint-disable-next-line no-empty-pattern -- Playwright は、第1引数を分割代入で読み、使う依存を決める
      async ({}, use) => {
        const server = await startIsolatedServer(options);
        let failure: unknown;
        try {
          await use(server);
        } catch (error) {
          failure = error;
        }
        // テストが落ちたときも、サーバーは必ず片付ける。片付けの失敗(外への通信)は、テストの失敗に足す。
        try {
          await server.stop();
        } catch (error) {
          failure ??= error;
        }
        if (failure !== undefined) throw failure;
      },
      { timeout: SERVER_SETUP_MS },
    ],
  });
}

export { expect };
