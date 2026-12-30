/**
 * 確認待ちの PR が、人が動くまで進まないときの理由の文。`afktory wait --for checkable` が使う。
 *
 * 何が止めているかと、次に動く側は、サーバーが決める(詳細の応答の `pullRequestWait`)。ここでは、その答えから文を選ぶだけである。
 */

import type { PullRequestWait, StartBlocker } from "@/shared/api-types";
import { changeRequestWaitOfCause } from "@/shared/request-entry-text";
import {
  changeRequestWaitText,
  START_BLOCKER_LABELS,
} from "@/shared/run-labels";

type Reason = PullRequestWait["reason"];
type Cause = NonNullable<PullRequestWait["cause"]>;

const REVIEW = "PR のレビュー";
const CHANGE_REQUEST = "修正依頼";
const CI = "CI";

// 落ちた CI の文。理由は、人の出番と、詳細の「CI の失敗」が言う。
const CI_FAILED_TEXT = "失敗しています。人が操作するまで進みません";

// 待っているものの呼び名。理由を足したときの漏れは、型が断る。
const SUBJECTS = {
  reviewing: REVIEW,
  review_queued: REVIEW,
  handoff_pending: REVIEW,
  fix_queued: REVIEW,
  fix_update_hold: REVIEW,
  fix_update_pending: REVIEW,
  fix_usage_threshold: REVIEW,
  fix_usage_limit: REVIEW,
  fix_running: REVIEW,
  rereview_pending: REVIEW,
  review_blocked: REVIEW,
  review_paused: REVIEW,
  review_awaiting_input: REVIEW,
  rereview_undecided: REVIEW,
  handoff_undecided: REVIEW,
  review_post_pending: REVIEW,
  change_request_queued: CHANGE_REQUEST,
  change_request_blocked: CHANGE_REQUEST,
  ci_repairing: CI,
  ci_failed: CI,
} as const satisfies Record<Reason, string>;

// レビューを止めているものの文。着手できない理由の文は `START_BLOCKER_LABELS` にある。
// 人を待つレビューの理由にならないもの(修正依頼だけを止めるものと、ひとりでに解けるもの)は、null にする。
// 止めているものを足したときの漏れは、型が断る。
const REVIEW_CAUSE_TEXTS = {
  auto_run_off: "自動進行が無効のため進みません。有効にすると進みます",
  paused_by_person: "人が一時停止にしました",
  resume_needed: "一時停止しています。「再開」を押すまで続きません",
  answer_needed: "質問への答えを待っています",
  usage_limited: null,
  usage_threshold: null,
  repository_unavailable: null,
  finding_off: null,
  finding_review_off: null,
  finding_label_gone: null,
  finding_label_unverified: null,
  review_undecided: null,
  held: null,
  update_pending: null,
} as const satisfies Record<Exclude<Cause, StartBlocker>, string | null>;

// 待っているものか、止めているものを読めないとき(知らない値を返す新しいサーバーなど)の文。
const UNKNOWN_CAUSE_TEXT = "人が操作するまで進みません";

function isStartBlocker(cause: Cause): cause is StartBlocker {
  return Object.hasOwn(START_BLOCKER_LABELS, cause);
}

function requestCauseText(cause: Cause): string | null {
  const wait = changeRequestWaitOfCause(cause);
  return wait === undefined ? null : changeRequestWaitText(wait);
}

function reviewCauseText(cause: Cause): string | null {
  return isStartBlocker(cause)
    ? START_BLOCKER_LABELS[cause]
    : REVIEW_CAUSE_TEXTS[cause];
}

/**
 * 人が動くまで進まない PR の待ちの、理由の文を決める。
 *
 * 修正依頼の文は、詳細の知らせの帯と同じ文にする。ただし、ファクトリーが並べた衝突の解消でも、何が止めているかを言う。
 *
 * @param wait 次に動く側が人である待ち(詳細の応答の `pullRequestWait`)。
 * @returns 待っているものと、止めているもの(`修正依頼: リポジトリを使えないため…`)。文末の句点は付けない。知らない理由では、待っているものを付けない。
 */
export function pullRequestWaitText({
  reason,
  cause,
}: Pick<PullRequestWait, "reason" | "cause">): string {
  if (!Object.hasOwn(SUBJECTS, reason)) return UNKNOWN_CAUSE_TEXT;
  const subject = SUBJECTS[reason];
  if (subject === CI) return `${subject}: ${CI_FAILED_TEXT}`;
  const textOf =
    subject === CHANGE_REQUEST ? requestCauseText : reviewCauseText;
  const text = cause === null ? null : textOf(cause);
  return `${subject}: ${text ?? UNKNOWN_CAUSE_TEXT}`;
}
