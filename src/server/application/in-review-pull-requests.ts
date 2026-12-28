import type { InReviewRun } from "@/server/application/ports/run-repository";
import { followsPullRequest } from "@/server/domain/work-item";

/** 確認待ちのタスクの PR。PR を作った実行と、その PR の番号。 */
export type InReviewPullRequest = {
  readonly run: InReviewRun;
  readonly number: number;
};

/**
 * 確認待ちのタスクの、今の PR を選ぶ。
 *
 * タスクごとに、新しい順で最初の実行を、今の PR を作った実行とする。PR を作る流れでないタスク(初期設定と調査)と、PR の番号のない実行は含めない。
 * GitHub のコメントの受け取りが対象にする PR と、その止まりを知らせる対象が、同じ PR になるようにするため。
 *
 * @param runs 確認待ちのタスクの、PR を作った実行。新しい順(`RunRepository.listInReview`)。
 */
export function inReviewPullRequests(
  runs: readonly InReviewRun[],
): InReviewPullRequest[] {
  const seen = new Set<string>();
  return runs.flatMap((run) => {
    if (seen.has(run.workItemId)) return [];
    seen.add(run.workItemId);
    return run.prNumber === null || !followsPullRequest(run.workItemKind)
      ? []
      : [{ run, number: run.prNumber }];
  });
}
