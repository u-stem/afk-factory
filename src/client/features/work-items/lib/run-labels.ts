import type { WorkItemRunSummary } from "@/client/features/work-items/api/work-items-api";
import {
  isResumelessPauseReason,
  type ResumelessPauseReason,
} from "@/client/features/work-items/lib/ci-pause";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import type { SectionId } from "@/shared/work-item-sections";

/** 未完了の一覧の区切りの見出し。状態の表示名(`shared/work-item-labels`)と同じ言葉である。 */
export const SECTION_LABELS = {
  failed: STATUS_LABELS.failed,
  in_review: STATUS_LABELS.in_review,
  paused: STATUS_LABELS.paused,
  running: STATUS_LABELS.running,
  todo: STATUS_LABELS.todo,
  on_hold: STATUS_LABELS.on_hold,
} as const satisfies Record<SectionId, string>;

/**
 * 実行が何回目かを書く(`1 回目`)。
 *
 * @param attempt 同じ作業項目の何回目の実行か。1 から数える。
 * @returns 書いた文字列。
 */
export function attemptText(attempt: number): string {
  return `${attempt} 回目`;
}

// 一時停止した回の中に置く、続きから進むきっかけの文。「再開」を出さない理由だけ、そのきっかけを書く。
const PAUSED_RUN_HINTS = {
  ci_files_changed: "承認すると、この回の続きから進めます。",
  ci_exposure: "CI の設定を確かめ終えると、この回の続きから進めます。",
  draft_approval: "承認すると、この回の続きから進めます。",
} as const satisfies Record<ResumelessPauseReason, string>;

/**
 * 一時停止した回の中に置く、この回がどうすれば続きから進むかの文。
 *
 * CI の確かめで止めた回(`ci_files_changed`、`ci_exposure`)と、設定の案の承認を待つ回(`draft_approval`)は「再開」を出さないので、代わりに進むきっかけを書く。
 * 「承認して進める」を押した後のように、再開を求めた後は、ほかの理由と同じく再開したときのことを書く。
 *
 * @param run 実行の一時停止の理由と、再開を求めたか。
 */
export function pausedRunHint(
  run: Pick<WorkItemRunSummary, "pauseReason" | "resumeRequested">,
): string {
  const reason = run.pauseReason;
  if (!run.resumeRequested && isResumelessPauseReason(reason)) {
    return PAUSED_RUN_HINTS[reason];
  }
  return "再開すると、この回の続きから進めます。";
}

/**
 * 実行の表示に、時刻とともに変わる文があるか。あれば、分の境目ごとに描き直す。
 *
 * 進行中は経った時間、解除の時刻のある一時停止は「…に解除」の日付(今日なら省く)が変わる。
 * 「再開」を押した一時停止は、時刻を出さない(`pauseText`)ので、変わる文がない。
 *
 * @param run 実行の結果、利用の上限の解除の時刻(ISO 8601)、「再開」を押したか。
 */
export function hasClockText(
  run: Pick<WorkItemRunSummary, "result" | "resumesAt" | "resumeRequested">,
): boolean {
  return (
    run.result === "running" ||
    (run.result === "paused" && run.resumesAt !== null && !run.resumeRequested)
  );
}
