/**
 * e2e の前に、重い実行の順番待ちを通す。
 *
 * 手元では、`bun run test:parallel` と同じ鍵を取り合う(docs/development/testing.md の「重い実行の順番待ち」)。
 * CI では、順番待ちを飛ばす。
 */

import { join } from "node:path";

import { enterHeavyRun } from "@tools/run-queue/heavy-run";

const REPO_ROOT = join(import.meta.dir, "..");

/**
 * 鍵を取り、テストが終わったときに返す関数を返す。
 *
 * @returns Playwright が、すべてのテストの後に呼ぶ後片付け。
 */
export default async function globalSetup(): Promise<() => void> {
  const lease = await enterHeavyRun({ label: "e2e", cwd: REPO_ROOT });
  return () => lease.release();
}
