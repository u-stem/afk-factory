import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import {
  automatedStreak,
  type CommentIntakeState,
  judgeCommentIntake,
} from "@/server/domain/comment-intake";

/**
 * 確認待ちの項目の、GitHub のコメントの受け取りの状態を決める。
 *
 * 同じ PR の、実行を始めた依頼から、画面と CLI からの依頼を挟まずに続いた回数を数える。
 * 並んでいる依頼が、画面か CLI で打った中身を持つときは、数え直す。
 * 状態の API が読むたびに調べる。確認待ちの項目だけなので、数が少ないため。
 *
 * @param deps 修正依頼の保存先。
 * @param workItemId 作業項目の ID。
 * @param originRunId 今の PR を作った実行。ほかの PR の依頼は、数えない。
 * @param headHeld PR の先頭が、ファクトリーが最後に push したコミットと違うために、止めているか。
 */
export function commentIntakeOf(
  deps: {
    readonly changeRequests: Pick<
      ChangeRequestRepository,
      "findQueued" | "listStartedByWorkItem"
    >;
  },
  workItemId: string,
  originRunId: string,
  headHeld: boolean,
): CommentIntakeState {
  const started = deps.changeRequests
    .listStartedByWorkItem(workItemId)
    .filter((request) => request.originRunId === originRunId);
  const queued = deps.changeRequests.findQueued(workItemId);
  return judgeCommentIntake({
    streak: automatedStreak(started),
    queuedHasScreen:
      queued?.entries.some((entry) => entry.kind === "screen") ?? false,
    headHeld,
  });
}
