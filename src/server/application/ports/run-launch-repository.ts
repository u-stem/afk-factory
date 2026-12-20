import type {
  LaunchSession,
  PreviousLaunch,
  RunLaunch,
} from "@/server/domain/run-launch";

/** 実行ごとの、エージェントの起動の記録の保存先。 */
export interface RunLaunchRepository {
  /**
   * 起動の記録を足す。
   *
   * 起動ごとに1回、最初の `system/init` を受けたときに呼ぶ。
   * 足した後に書き換えるのは、`recordUsedModels` だけである。
   *
   * @param launch 足す記録。
   * @param session 起動のセッションと、渡した道具の組。`findLastOfSession` が読む。
   * @returns 足した行を指す印。`recordUsedModels` に渡す。
   */
  add(launch: RunLaunch, session: LaunchSession): number;
  /**
   * 起動が呼んだモデルを、足した行に書く。
   *
   * 起動が `result` を受けたときに、1回だけ呼ぶ。
   *
   * @param id `add` が返した印。
   * @param usedModels 呼んだモデルの完全な名前。
   */
  recordUsedModels(id: number, usedModels: readonly string[]): void;
  /**
   * 実行の1つのセッションの、最後に足した起動を返す。
   *
   * @param runId 実行の ID。
   * @param sessionId セッションの ID。
   * @returns 最後の起動。そのセッションの記録がないか、道具の組が分からないときは undefined。セッションを残す前の記録は、見つからない。
   */
  findLastOfSession(
    runId: string,
    sessionId: string,
  ): PreviousLaunch | undefined;
  /**
   * 作業項目の実行ごとの起動の記録を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID ごとの、起動した順の記録。記録のない実行は持たない。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, readonly RunLaunch[]>;
}
