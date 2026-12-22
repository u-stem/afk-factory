import type { WorkItemRunSummary } from "@/client/features/work-items/api/work-items-api";
import {
  isDecisionPauseReason,
  STOP_GAVE_UP_TEXT,
} from "@/shared/run-failure-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import type { SectionId } from "@/shared/work-item-sections";

/** 要対応、自動、保留のタブの、区切りの見出し。状態の表示名(`shared/work-item-labels`)と同じ言葉である。 */
export const SECTION_LABELS = {
  awaiting_input: STATUS_LABELS.awaiting_input,
  failed: STATUS_LABELS.failed,
  in_review: STATUS_LABELS.in_review,
  paused: STATUS_LABELS.paused,
  running: STATUS_LABELS.running,
  merge_checking: STATUS_LABELS.merge_checking,
  awaiting_children: STATUS_LABELS.awaiting_children,
  todo: STATUS_LABELS.todo,
  on_hold: STATUS_LABELS.on_hold,
} as const satisfies Record<SectionId, string>;

/**
 * 一時停止した回の中に置く、この回がどうすれば続きから進むかの文。
 *
 * 人の判断を待つ回(`ci_files_changed`、`requirements_review`、`design_review`)は「再開」を出さないので、代わりに進むきっかけを書く。
 * 人の判断を待つ回が、承認された後は、人がすることがないので、実行の枠が空いたら続きから進めることを書く。
 * 利用者が「再開」を押した後は、再開したときのことを書く。
 * 要件か設計のやり直しで足した実行(`requirements_redo`、`design_redo`)は、始まるのを待っているので、枠が空いたら始めることを書く。
 * ファクトリーが止まった後に、ファクトリーが自分で再開する回は、利用者がすることがないので、枠が空いたら自動で続きから進めることを書く。
 * 自動進行が入っているのに、回数か長さの上限でファクトリーが再開しなかった回は、自動では再開しなかったことと、「再開」で続けられることを書く。
 *
 * @param run 実行の一時停止の理由と、再開を求めたか、ファクトリーが自分で再開するか。
 */
export function pausedRunHint(
  run: Pick<
    WorkItemRunSummary,
    "pauseReason" | "resumeRequested" | "stopResume"
  >,
): string {
  // 要件か設計のやり直しで足した実行は、再開を押さずに、枠が空くと始まる。再開の文は、合わない。
  if (run.pauseReason === "requirements_redo") {
    return "実行の枠が空いたら要件を書き直します。";
  }
  if (run.pauseReason === "design_redo") {
    return "実行の枠が空いたら設計を書き直します。";
  }
  // 承認した後は、人がすることがない。再開の文は、合わない。
  if (run.resumeRequested && isDecisionPauseReason(run.pauseReason)) {
    return "実行の枠が空いたらこの回の続きから進めます。";
  }
  // 止まった後に、ファクトリーが自分で再開する回は、人がすることがない。サーバーは、「再開」を押した後には `none` を返す。
  if (run.stopResume === "will_resume") {
    return "実行の枠が空いたら自動でこの回の続きから進めます。";
  }
  // 自動進行が入っているのに、ファクトリーが再開しなかった回は、そのことと、「再開」で続けられることを伝える。
  if (run.stopResume === "gave_up") {
    return `${STOP_GAVE_UP_TEXT}。「再開」を押すとこの回の続きから進めます。`;
  }
  if (!run.resumeRequested && run.pauseReason === "ci_files_changed") {
    return "承認するとこの回の続きから進めます。";
  }
  if (!run.resumeRequested && run.pauseReason === "requirements_review") {
    return "要件を承認するとこの回の続きから進めます。";
  }
  if (!run.resumeRequested && run.pauseReason === "design_review") {
    return "設計を承認するとこの回の続きから進めます。";
  }
  return "再開するとこの回の続きから進めます。";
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
