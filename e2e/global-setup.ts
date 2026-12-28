/**
 * e2e の前に、重い実行の順番待ちを通し、隔離したサーバーを1つ起こす。
 *
 * 手元では、`bun run test:parallel` と同じ鍵を取り合う(docs/development/testing.md の「重い実行の順番待ち」)。
 * CI では、順番待ちを飛ばす。
 * サーバーは、見本(`tools/showcase/`)を書いた DB で起こし、すべてのプロジェクトで共有する。
 * 見本のパスから、テストの題を作るので、テストのファイルを読む前に起こす必要がある。
 */

import { join } from "node:path";

import { enterHeavyRun } from "@tools/run-queue/heavy-run";

import { startIsolatedServer } from "./isolated-server";
import { publishServer } from "./server-handoff";

const REPO_ROOT = join(import.meta.dir, "..");

/**
 * 鍵を取り、サーバーを起こして、テストが終わったときに片付ける関数を返す。
 *
 * @returns Playwright が、すべてのテストの後に呼ぶ後片付け。サーバーを止め、外へ出ようとした通信があれば投げる。鍵はその後に返す。
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const lease = await enterHeavyRun({ label: "e2e", cwd: REPO_ROOT });
  try {
    const server = await startIsolatedServer();
    try {
      // 画面を、テストの前に作らせておく。テストが起こすサーバーは、これを受け取る(`shared-client.ts`)。
      const { ok, status } = await fetch(server.url);
      if (!ok) {
        throw new Error(
          `The shared server did not build the client: HTTP ${status}`,
        );
      }
    } catch (error) {
      await server.stop().catch(() => {});
      throw error;
    }
    publishServer(server);
    return async () => {
      try {
        await server.stop();
      } finally {
        lease.release();
      }
    };
  } catch (error) {
    lease.release();
    throw error;
  }
}
