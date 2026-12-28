import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import {
  automatedStreak,
  type CommentHold,
  type CommentIntakeState,
  judgeCommentIntake,
} from "@/server/domain/comment-intake";

/**
 * 確認待ちのタスクの、GitHub のコメントの受け取りの状態を決める。
 *
 * 同じ PR の、実行を始めた依頼から、画面と CLI からの依頼を挟まずに続いた回数を数える。
 * 並んでいる依頼が、画面か CLI で打った中身を持つときは、数え直す。
 * 状態の API が読むたびに調べる。確認待ちのタスクだけなので、数が少ないため。
 *
 * @param deps 修正依頼の保存先と、続ける回数の上限を読む設定の保存先。
 * @param workItemId タスクの ID。
 * @param originRunId 今の PR を作った実行。ほかの PR の依頼は、数えない。
 * @param hold GitHub を読んで決めた、止めている理由(先頭が違う、コメントが読み切れない)。止めていなければ null。
 * @param startingRunId 着手の直前の状態を読むときの、今の修正の実行の ID。その実行の依頼は、まだ並んでいるものとして扱う。
 *   続いた回数に数えないので、上限の回の実行が、自分を数えて上限に当たらない。打った中身を持てば、並んでいるときと同じに、数え直す。省くと、今の状態を読む。
 */
export function commentIntakeOf(
  deps: {
    readonly changeRequests: Pick<
      ChangeRequestRepository,
      "listMarksByPullRequest"
    >;
    readonly settings: Pick<FactorySettingsRepository, "get">;
  },
  workItemId: string,
  originRunId: string,
  hold: CommentHold | null,
  startingRunId?: string,
): CommentIntakeState {
  // 中身は読まない。数える依頼は、実行を始めたものだけで、並んでいる依頼は、打った中身を持つかだけを見る。
  const marks = deps.changeRequests
    .listMarksByPullRequest(workItemId, originRunId)
    .map((mark) =>
      startingRunId !== undefined && mark.runId === startingRunId
        ? { ...mark, runId: null, withdrawn: false }
        : mark,
    );
  const queued = marks.find((mark) => mark.runId === null && !mark.withdrawn);
  return judgeCommentIntake({
    streak: automatedStreak(marks.filter((mark) => mark.runId !== null)),
    limit: deps.settings.get().automatedRevisionLimit,
    queuedHasHumanEntry: queued?.hasHumanEntry ?? false,
    hold,
  });
}
