import type { CallTotal } from "@/server/domain/run-cost";
import type {
  LaunchSession,
  PreviousLaunch,
  RunLaunch,
} from "@/server/domain/run-launch";

/** 呼び出しの集計(`callTotals`)を、まだ書いていない起動。 */
export type UntotaledLaunch = {
  /** 起動の記録の行を指す印。 */
  readonly id: number;
  readonly runId: string;
  /** 起動の鍵。鍵を持たない起動は、記録と結べないので、含まない。 */
  readonly telemetryKey: string;
};

/** 実行ごとの、エージェントの起動の記録の保存先。 */
export interface RunLaunchRepository {
  /**
   * 起動の記録を足す。
   *
   * 起動ごとに1回、最初の `system/init` を受けたときに呼ぶ。
   * 足した後に書き換えるのは、`recordUsedModels` と `recordCallTotals` だけである。
   *
   * @param launch 足す記録。
   * @param session 起動のセッションと、渡した道具の組。`findLastOfSession` が読む。
   * @returns 足した行を指す印。`recordUsedModels` と `recordCallTotals` に渡す。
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
   * 起動の呼び出しの集計を、足した行に書く。
   *
   * まだ書いていない行にだけ書く。書いてある行は、変えない。
   *
   * @param id `add` が返した印か、`UntotaledLaunch` の `id`。
   * @param totals 起動の集計。記録が届かなかった起動は空の配列。
   */
  recordCallTotals(id: number, totals: readonly CallTotal[]): void;
  /**
   * 1つの実行の、集計をまだ書いていない起動を返す。
   *
   * @param runId 実行の ID。
   * @returns 起動した順の起動。鍵を持たない起動は含まない。
   */
  listUntotaledOfRun(runId: string): readonly UntotaledLaunch[];
  /**
   * すべての実行から、集計をまだ書いていない起動を、小分けに返す。
   *
   * @param page.afterId この印より後に足した起動だけを返す。はじめから読むときは 0。
   * @param page.limit 返す件数の上限。
   * @returns 起動した順の起動。鍵を持たない起動は含まない。
   */
  listUntotaled(page: {
    readonly afterId: number;
    readonly limit: number;
  }): readonly UntotaledLaunch[];
  /**
   * すべての実行の、effort を頼まなかった起動の、呼び出しの集計を返す。
   *
   * @param limit さかのぼる起動の数の上限。集計を書いていない起動は数えない。
   * @returns 新しい起動から順の、起動ごとの集計。保存した値の形が違う起動は含まない。
   */
  listRecentTotalsWithoutEffort(
    limit: number,
  ): readonly (readonly CallTotal[])[];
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
