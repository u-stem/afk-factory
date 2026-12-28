import {
  type ChangeRequestRefusal,
  judgeChangeRequest,
} from "@/server/domain/change-request";
import type { CommentIntakeState } from "@/server/domain/comment-intake";
import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

/**
 * 衝突の自動の解消を並べるか決めるときの、事実の一式。
 *
 * GitHub と保存先から読んだ値で、決める関数は、読み取りも書き込みもしない。
 */
export type AutoResolutionFacts = {
  /** PR を作った実行に、衝突の印が付いているか。 */
  readonly conflicting: boolean;
  readonly item: {
    readonly status: WorkItemStatus;
    readonly kind: WorkItemKind;
  };
  /** 自動進行が入っているか。 */
  readonly autoRun: boolean;
  /** そのタスクに、実行を始めていない、取り下げていない依頼があるか。 */
  readonly queued: boolean;
  /** PR を作った実行の、既定のブランチの名前。分からなければ null。 */
  readonly defaultBranch: string | null;
  /** PR の取り込み先のブランチの名前。GitHub から読めなければ null。 */
  readonly baseRefName: string | null;
  /** PR の先頭のコミット。GitHub から読めなければ null。 */
  readonly headSha: string | null;
  /** ファクトリーが最後に push したコミット。記録がなければ null。 */
  readonly pushedSha: string | null;
  /** GitHub のコメントの受け取りの状態。上限(`paused_limit`)だけを見る。 */
  readonly commentIntake: CommentIntakeState;
  /**
   * PR が承認済みか。承認でないと分かれば false、承認済みなら true、GitHub から読めなければ null。
   * 承認でないと分かる値は、レビューが要らないか、まだないとき(空の値)、直しの依頼、レビュー待ちである。
   */
  readonly approved: boolean | null;
  /** PR に自動マージが設定されているか。設定されていなければ false、設定されていれば true、GitHub から読めなければ null。 */
  readonly autoMerge: boolean | null;
  /**
   * 一番新しい、ファクトリーが並べた衝突の解消の依頼が始めた実行。始めた依頼がなければ undefined。
   *
   * `pushedSha` は、その実行が push したコミットで、push しなかったときは null。
   * `pushedSince` は、その実行より後に、同じ PR へ実行が push したか。
   */
  readonly lastAttempt:
    | {
        readonly pushedSha: string | null;
        readonly pushedSince: boolean;
      }
    | undefined;
  /** PR のレビューが実行中か、その指摘を修正に渡すかが、まだ決まっていないか。 */
  readonly reviewUndecided: boolean;
};

/**
 * 並べない理由。
 *
 * - `not_conflicting`: 衝突の印がない
 * - `not_change_requestable`、`setup_not_change_requestable`: 確認待ちでないか、初期設定のタスクで、修正依頼を受けられない(`judgeChangeRequest`)
 * - `auto_run_off`: 自動進行が切れている
 * - `already_queued`: 並んでいる依頼がある
 * - `base_not_default`: PR の取り込み先が、PR を作った実行の既定のブランチと同じとは確かめられない
 * - `head_unverified`: PR の先頭が、ファクトリーが最後に push したコミットと同じとは確かめられない
 * - `review_state_unsafe`: PR が承認済みか、自動マージが設定されているか、どちらかが読めない。ファクトリーが書いたマージを、人の確認なしで載せないため
 * - `limit_reached`: 画面と CLI からの依頼を挟まない修正の実行が、上限まで続いている
 * - `attempt_without_push`: 前の自動の解消が push せずに終わり、その後にファクトリーが push していない
 * - `review_undecided`: ほかの条件はすべて満たすが、PR のレビューが実行中か、その指摘を渡すかが決まっていない。決まれば並べる
 */
export type AutoResolutionRefusal =
  | "not_conflicting"
  | ChangeRequestRefusal
  | "auto_run_off"
  | "already_queued"
  | "base_not_default"
  | "head_unverified"
  | "review_state_unsafe"
  | "limit_reached"
  | "attempt_without_push"
  | "review_undecided";

/**
 * 衝突している確認待ちの PR に、衝突の解消の依頼(`auto_conflict`)を、ファクトリーが自分で並べてよいかを決める。
 *
 * 次をすべて満たすときだけ、並べてよい。見る順に、最初に外れた条件を理由にする。
 * - 衝突の印があり、タスクが修正依頼を受けられる(`judgeChangeRequest`。初期設定のタスクは受けられない)
 * - 自動進行が入っている。切れていれば、何も並べない
 * - 並んでいる依頼がない。並んでいる依頼には、足さない
 * - PR の取り込み先が、PR を作った実行の既定のブランチである
 * - PR の先頭が、ファクトリーが最後に push したコミットである。人が push した先頭の上では、並べない
 * - PR が、承認済みでなく、自動マージも設定されていない。どちらかが読めなければ、並べない(読めない値は、安全とは言えない)
 * - 画面と CLI の依頼を挟まない修正の実行が、上限まで続いていない(コメントの受け取りと、同じ数を共有する)
 * - 前の自動の解消が、push せずに終わっていれば、その後にファクトリーが push している。失敗、中止、取り込まずに終えた終わり(衝突がもうないか、GitHub の判断を確かめられなかった)を、同じに扱う
 * - PR のレビューの実行中でなく、その指摘を修正に渡すかも決まっている。解消が先頭を進めると、指摘が渡らなくなるため。最後に見て、待っても並べない衝突の理由を隠さない
 *
 * @param facts 読んだ事実。
 * @returns 並べてよければ成功を、並べなければ最初に外れた条件を返す。
 */
export function judgeAutoResolution(
  facts: AutoResolutionFacts,
):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: AutoResolutionRefusal } {
  if (!facts.conflicting) return { ok: false, reason: "not_conflicting" };
  const refusal = judgeChangeRequest(facts.item);
  if (!refusal.ok) return refusal;
  if (!facts.autoRun) return { ok: false, reason: "auto_run_off" };
  if (facts.queued) return { ok: false, reason: "already_queued" };
  if (
    facts.defaultBranch === null ||
    facts.baseRefName !== facts.defaultBranch
  ) {
    return { ok: false, reason: "base_not_default" };
  }
  if (facts.headSha === null || facts.headSha !== facts.pushedSha) {
    return { ok: false, reason: "head_unverified" };
  }
  if (facts.approved !== false || facts.autoMerge !== false) {
    return { ok: false, reason: "review_state_unsafe" };
  }
  if (facts.commentIntake === "paused_limit") {
    return { ok: false, reason: "limit_reached" };
  }
  const attempt = facts.lastAttempt;
  if (
    attempt !== undefined &&
    attempt.pushedSha === null &&
    !attempt.pushedSince
  ) {
    return { ok: false, reason: "attempt_without_push" };
  }
  if (facts.reviewUndecided) return { ok: false, reason: "review_undecided" };
  return { ok: true };
}
