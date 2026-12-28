import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import {
  CI_REGISTER_GRACE_MS,
  type CiProgress,
} from "@/server/domain/commit-checks";

/** 取り込みが読んだ、開いている PR の値。 */
export type SeenPullRequest = Extract<
  PullRequestStatus,
  { readonly state: "open" }
>;

/**
 * GitHub を読んで決めた、確認待ちの PR の先頭のコミットと、その CI の進み具合を、メモリに持つ。
 *
 * 鍵は、PR を作った実行の ID である(`PullRequestConflicts` と同じ)。閉じた PR の記録が、やり直した後の PR に掛からないようにするため。
 * PR の取り込みが、GitHub を読むたびに書き、ファクトリーの状態の `checkablePullRequests` と、CI の失敗の記録(`createRecordCiResult`)と、片づいていない失敗の読み(`createCurrentCiRepair`)が読む。
 * CI の失敗の見張り(`createRepairFailedCi`)が、GitHub に問い合わせ直さずに直し始めてよいかを確かめるために、PR の値も持つ。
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
   * @param listedAtMs 読む PR を決めた時刻(UTC のミリ秒)。省けば今の時刻。読む間に修正の実行が始まっても、その前に読んだものとするため。
   * @param pullRequest 読んだ PR の値。
   */
  set(
    originRunId: string,
    headSha: string,
    ci: CiProgress | undefined,
    listedAtMs?: number,
    pullRequest?: SeenPullRequest,
  ): void;
  /** 最後に読んだ PR の値を返す。読んでいなければ undefined。 */
  seen(originRunId: string): SeenPullRequest | undefined;
  /**
   * PR の CI が終わった先頭のコミットを返す。
   *
   * チェックが1つも報告されていない(`none`)ときは、同じ先頭を初めて見てから `CI_REGISTER_GRACE_MS` が過ぎた後だけ、終わったとみなす。
   * push の数秒後に、チェックが付くため。
   * 最後に書いた時刻(`set` の `listedAtMs`)が `notReadBeforeMs` より前なら、終わっていないものとする。
   * その後に始まった修正の実行が、先頭を替えたかもしれないため。
   *
   * @param originRunId PR を作った実行の ID。
   * @param notReadBeforeMs これより前に読んだ記録を使わない時刻(UTC のミリ秒)。省けば、いつ読んだ記録も使う。
   * @returns 先頭のコミットの SHA。終わっていないか、読んでいなければ undefined。
   */
  finishedHead(
    originRunId: string,
    notReadBeforeMs?: number,
  ): string | undefined;
  /**
   * PR の先頭が `headSha` で、その CI が動いているか。読んでいなければ false。
   *
   * CI を読めなかった回は、前の回の進み具合で答える(`set`)。
   * その先頭の CI を一度も読めていなければ false。サーバーを起こし直した直後に、止まっている失敗を、動いているとしないため。
   */
  isRunning(originRunId: string, headSha: string): boolean;
  /** `originRunIds` にない実行の記録を、すべて捨てる。確認待ちでなくなったタスクと、PR が替わったタスクの記録を残さないため。 */
  retain(originRunIds: ReadonlySet<string>): void;
};

type Entry = {
  readonly headSha: string;
  readonly ci: CiProgress;
  /** この先頭の CI を、一度でも読めたか。偽なら、`ci` は読んだ値でなく、終わっていないものとして置いた値である。 */
  readonly ciRead: boolean;
  /** この先頭を初めて見た時刻(ミリ秒)。 */
  readonly sinceMs: number;
  /** 最後に書いた時刻(ミリ秒)。読む PR を決めた時刻である。 */
  readonly readAtMs: number;
  readonly pullRequest: SeenPullRequest | undefined;
};

/**
 * 確認待ちの PR の CI の進み具合を、メモリに持つ置き場を作る。
 *
 * @param clock 今の時刻(ミリ秒)を返す関数。
 */
export function createPullRequestCi(clock: () => number): PullRequestCi {
  const entries = new Map<string, Entry>();
  return {
    set(originRunId, headSha, ci, listedAtMs, pullRequest) {
      const entry = entries.get(originRunId);
      const sameHead = entry?.headSha === headSha;
      entries.set(originRunId, {
        headSha,
        ci: ci ?? (sameHead ? entry.ci : "running"),
        ciRead: ci !== undefined || (sameHead && entry.ciRead),
        sinceMs: sameHead ? entry.sinceMs : clock(),
        readAtMs: listedAtMs ?? clock(),
        pullRequest,
      });
    },
    seen: (originRunId) => entries.get(originRunId)?.pullRequest,
    finishedHead(originRunId, notReadBeforeMs) {
      const entry = entries.get(originRunId);
      if (entry === undefined) return undefined;
      if (notReadBeforeMs !== undefined && entry.readAtMs < notReadBeforeMs) {
        return undefined;
      }
      const finished =
        entry.ci === "finished" ||
        (entry.ci === "none" &&
          clock() - entry.sinceMs >= CI_REGISTER_GRACE_MS);
      return finished ? entry.headSha : undefined;
    },
    isRunning(originRunId, headSha) {
      const entry = entries.get(originRunId);
      return (
        entry?.headSha === headSha && entry.ciRead && entry.ci === "running"
      );
    },
    retain(originRunIds) {
      for (const originRunId of entries.keys()) {
        if (!originRunIds.has(originRunId)) entries.delete(originRunId);
      }
    },
  };
}
