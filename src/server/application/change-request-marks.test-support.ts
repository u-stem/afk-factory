import type { ChangeRequestMark } from "@/server/application/ports/change-request-repository";
import {
  type ChangeRequest,
  everyEntryAnswers,
  isAutoCiOnly,
  isCiEntryKind,
  someEntryAnswers,
} from "@/server/domain/change-request";

/**
 * 依頼から、保存先の `listMarksByPullRequest` が返す印を作る。テストの偽の保存先が使う。
 *
 * @param requests 1つのタスクの依頼。新しい順に渡す。
 * @param originRunId PR を作った実行の ID。ほかの PR の依頼は、印にしない。
 */
export function marksOf(
  requests: readonly ChangeRequest[],
  originRunId: string,
): ChangeRequestMark[] {
  return requests
    .filter((request) => request.originRunId === originRunId)
    .map((request) => ({
      id: request.id,
      runId: request.runId,
      withdrawn: request.withdrawnAt !== null,
      hasHumanEntry: someEntryAnswers("resetsAutomatedStreak", request.entries),
      countsTowardStreak: someEntryAnswers(
        "countsTowardAutomatedStreak",
        request.entries,
      ),
      hasCiEntry: request.entries.some(({ kind }) => isCiEntryKind(kind)),
      ciFixDeclined:
        !isAutoCiOnly(request.entries) &&
        request.entries.some(
          ({ kind, reply }) => isCiEntryKind(kind) && reply?.kind === "decline",
        ),
      skippedForCarryOver: everyEntryAnswers(
        "isSkippedForCarryOver",
        request.entries,
      ),
    }));
}
