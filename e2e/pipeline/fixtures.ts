/**
 * パイプラインのテスト(`e2e/pipeline/`)が使う、`test` と `expect`。
 *
 * ブラウザは開かない。サーバーの API を直に呼ぶので、`e2e/fixtures.ts` の `browserErrors`(ページを要する)は付けない。
 * そのため、`@playwright/test` から直に読む。ほかのテストは、`@e2e/fixtures` から読む。
 *
 * サーバーは、共有のものを使わず、テストごとに自分のものを起こして、終わりに片付ける(`factory`)。
 * テストが、サーバーの状態を変えるため。片付けは、外へ出ようとした通信があれば、テストを失敗にする。
 * 画面だけは、共有のサーバーが作ったものを受け取る(`e2e/shared-client.ts`)。
 */

import { watchHang } from "@e2e/hang-watch";
import {
  type IsolatedServer,
  type IsolatedServerOptions,
  startIsolatedServer,
} from "@e2e/isolated-server";
import { readServer } from "@e2e/server-handoff";
import { expect, type Page, test as base } from "@playwright/test";
import { signedInState } from "@tools/e2e-support/access-key";

import { ACCESS_KEY_STORAGE_KEY } from "@/client/lib/access-key";

/** サーバーの起動と片付けに許す時間。見本のあるサーバーより、betterleaks と origin の用意の分、長い。 */
const SERVER_SETUP_MS = 60_000;

/** `pipelineTest` のサーバーの起動のしかた。 */
export type PipelineOptions = Omit<IsolatedServerOptions, "clientFrom"> & {
  /** 画面を、サーバーに自分で作らせるか。省くと、共有のサーバーから受け取る。 */
  readonly buildsClient?: boolean;
};

/**
 * テストごとに、自分のサーバーを起こす `test` を作る。
 *
 * @param options サーバーの起動のしかた。パイプラインのテストは、見本を書かずに、着手する。
 * @returns `factory` で、起こしたサーバーを渡す `test`。`page` は、そのサーバーにサインインした状態で開く。
 *   サーバーを起こし直すと、ポートと鍵が替わるので、起こし直した後に画面を開くテストは、`signInPage` を呼ぶ。
 */
export function pipelineTest({ buildsClient, ...options }: PipelineOptions) {
  return base.extend<{ factory: IsolatedServer }>({
    factory: [
      // oxlint-disable-next-line no-empty-pattern -- Playwright は、第1引数を分割代入で読み、使う依存を決める
      async ({}, use) => {
        const server = await startIsolatedServer(
          buildsClient === true
            ? options
            : { ...options, clientFrom: readServer().url },
        );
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
    storageState: async ({ factory }, use) => {
      await use(signedInState(factory.url, factory.accessKey));
    },
    // 確かめ終えた後も、`page.route` で差し替える途中の応答が残ることがある。
    // 外さずにページを閉じると、応答を読めずに、通ったテストが失敗になる。
    page: async ({ page }, use, testInfo) => {
      const stopWatch = await watchHang(page, testInfo.title);
      await use(page);
      await stopWatch();
      await page.unrouteAll({ behavior: "ignoreErrors" });
    },
  });
}

/**
 * 次に開くページを、今のサーバーにサインインした状態にする。
 *
 * 鍵は、今のサーバーのオリジンにだけ置く。
 *
 * @param page 開くページ。
 * @param server 今のサーバー。
 */
export async function signInPage(
  page: Page,
  server: Pick<IsolatedServer, "url" | "accessKey">,
): Promise<void> {
  await page.addInitScript(
    ({ origin, name, key }) => {
      if (window.location.origin === origin) localStorage.setItem(name, key);
    },
    {
      origin: new URL(server.url).origin,
      name: ACCESS_KEY_STORAGE_KEY,
      key: server.accessKey,
    },
  );
}

export { expect };
