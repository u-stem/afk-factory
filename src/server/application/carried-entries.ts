import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { NewChangeRequestEntry } from "@/server/domain/change-request";
import { unansweredGithubEntries } from "@/server/domain/comment-intake";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";

/**
 * 新しい依頼の先頭に持ち越す、前の依頼の GitHub のコメントを返す。
 *
 * 項目の最近の修正の実行が、失敗したか中止された(答えを返さずに終えた)ときだけ、持ち越す。
 * その実行を始めた依頼の中身のうち、GitHub のコメントで、まだ答えのないものを、新しい ID で写す。
 * 画面と CLI の「もう一度」も、GitHub のコメントの受け取りも、答えのなかったコメントをやり直せるようにするため。
 * 成功した実行の依頼と、実行を始めた依頼がない項目は、何も持ち越さない。
 *
 * @param deps 修正依頼と実行の保存先と、ID の ports。
 * @param workItemId 作業項目の ID。
 * @param originRunId 新しい依頼が結ぶ、PR を作った実行。別の PR の依頼は、持ち越さない。
 * @returns 持ち越す中身。依頼の中身の数の上限(`REQUEST_ENTRIES_MAX`)までで、並びは、前の依頼のまま。
 */
export function carriedEntries(
  deps: {
    readonly changeRequests: Pick<
      ChangeRequestRepository,
      "listStartedByWorkItem"
    >;
    readonly runs: Pick<RunRepository, "findById">;
    readonly idGenerator: IdGenerator;
  },
  workItemId: string,
  originRunId: string,
): NewChangeRequestEntry[] {
  // 新しい順に並ぶので、同じ PR の最初の依頼が、最近の修正の実行を始めた依頼である。
  const previous = deps.changeRequests
    .listStartedByWorkItem(workItemId)
    .find((request) => request.originRunId === originRunId);
  if (previous === undefined || previous.runId === null) return [];
  const run = deps.runs.findById(previous.runId);
  if (run?.result !== "failed" && run?.result !== "canceled") return [];
  return unansweredGithubEntries(previous)
    .slice(0, REQUEST_ENTRIES_MAX)
    .map((entry) => ({ ...entry, id: deps.idGenerator.generate() }));
}
