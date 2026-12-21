import {
  CI_REGISTER_GRACE_MS,
  type CiProgress,
} from "@/server/domain/commit-checks";

/**
 * GitHub を読んで決めた、確認待ちの PR の先頭のコミットと、その CI の進み具合を、メモリに持つ。
 *
 * 鍵は、PR を作った実行の ID である(`PullRequestConflicts` と同じ)。閉じた PR の記録が、やり直した後の PR に掛からないようにするため。
 * PR の取り込みが、GitHub を読むたびに書き、ファクトリーの状態の `checkablePullRequests` が読む。
 * サーバーを起こし直すと消える。次の回に読み直すので、持ち越さなくてよい。
 */
export type PullRequestCi = {
  /**
   * PR を作った実行の PR の、今の先頭と、その CI の進み具合を書く。
   *
   * CI を読めなかったときは、同じ先頭なら、前の進み具合のままにする。
   * 先頭が替わっていれば、終わっていないものとして書く。前の先頭の CI で、終わったとしないため。
   *
   * @param originRunId PR を作った実行の ID。
   * @param headSha PR の先頭のコミット。
   * @param ci 先頭のコミットの CI の進み具合。読めなかったときは undefined。
   */
  set(originRunId: string, headSha: string, ci: CiProgress | undefined): void;
  /**
   * PR の CI が終わった先頭のコミットを返す。
   *
   * チェックが1つも報告されていない(`none`)ときは、同じ先頭を初めて見てから `CI_REGISTER_GRACE_MS` が過ぎた後だけ、終わったとみなす。
   * push の数秒後に、チェックが付くため。
   *
   * @param originRunId PR を作った実行の ID。
   * @returns 先頭のコミットの SHA。終わっていないか、読んでいなければ undefined。
   */
  finishedHead(originRunId: string): string | undefined;
  /** `originRunIds` にない実行の記録を、すべて捨てる。確認待ちでなくなった項目と、PR が替わった項目の記録を残さないため。 */
  retain(originRunIds: ReadonlySet<string>): void;
};

type Entry = {
  readonly headSha: string;
  readonly ci: CiProgress;
  /** この先頭を初めて見た時刻(ミリ秒)。 */
  readonly sinceMs: number;
};

/**
 * 確認待ちの PR の CI の進み具合を、メモリに持つ置き場を作る。
 *
 * @param clock 今の時刻(ミリ秒)を返す関数。
 */
export function createPullRequestCi(clock: () => number): PullRequestCi {
  const entries = new Map<string, Entry>();
  return {
    set(originRunId, headSha, ci) {
      const entry = entries.get(originRunId);
      const sameHead = entry?.headSha === headSha;
      entries.set(originRunId, {
        headSha,
        ci: ci ?? (sameHead ? entry.ci : "running"),
        sinceMs: sameHead ? entry.sinceMs : clock(),
      });
    },
    finishedHead(originRunId) {
      const entry = entries.get(originRunId);
      if (entry === undefined) return undefined;
      const finished =
        entry.ci === "finished" ||
        (entry.ci === "none" &&
          clock() - entry.sinceMs >= CI_REGISTER_GRACE_MS);
      return finished ? entry.headSha : undefined;
    },
    retain(originRunIds) {
      for (const originRunId of entries.keys()) {
        if (!originRunIds.has(originRunId)) entries.delete(originRunId);
      }
    },
  };
}
