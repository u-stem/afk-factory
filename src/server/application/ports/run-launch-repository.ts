import type { RunLaunch } from "@/server/domain/run-launch";

/** 実行ごとの、エージェントの起動の記録の保存先。 */
export interface RunLaunchRepository {
  /**
   * 起動の記録を足す。
   *
   * 起動ごとに1回、最初の `system/init` を受けたときに呼ぶ。足すだけで、書き換えない。
   *
   * @param launch 足す記録。
   */
  add(launch: RunLaunch): void;
  /**
   * 作業項目の実行ごとの起動の記録を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID ごとの、起動した順の記録。記録のない実行は持たない。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, readonly RunLaunch[]>;
}
