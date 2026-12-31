import type {
  WorkItemRunSummary,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import { type DesignView, proposesSplit } from "@/shared/gate-document-text";
import {
  isDecisionPauseReason,
  STOP_GAVE_UP_TEXT,
} from "@/shared/run-failure-text";
import {
  type ContinuationHold,
  continuationWaitText,
} from "@/shared/run-labels";
import { takesStartAfter } from "@/shared/start-after-text";

/**
 * 一時停止した回の中に置く、この回がどうすれば続きから進むかの文。
 *
 * 人の判断を待つ回(`ci_files_changed`、`requirements_review`、`design_review`)は「再開」を出さないので、代わりに進むきっかけを書く。
 * 人の判断を待つ回が、承認された後は、人がすることがないので、実行の枠が空いたら続きから進めることを書く。
 * 利用者が「再開」を押した後は、再開したときのことを書く。
 * 要件か設計のやり直しで足した実行(`requirements_redo`、`design_redo`)と、モックアップの直しを頼んだ実行(`mockup_redo`)は、始まるのを待っているので、枠が空いたら始めることを書く。
 * 承認された後と、やり直しか直しを待つ実行は、続きを止めているものがある間は、枠のことではなく、その理由を書く(`continuationWaitText`)。
 * ファクトリーが止まった後に、ファクトリーが自分で再開する回は、利用者がすることがないので、枠が空いたら自動で続きから進めることを書く。
 * 自動進行が入っているのに、回数か長さの上限でファクトリーが再開しなかった回は、自動では再開しなかったことと、「再開」で続けられることを書く。
 *
 * @param run 実行の一時停止の理由と、再開を求めたか、ファクトリーが自分で再開するか、設計の分ける案。
 * @param wait 続きを止めているもの(`continuationHoldOf`)。枠を待つだけなら null か、省く。
 */
export function pausedRunHint(
  run: Pick<
    WorkItemRunSummary,
    "pauseReason" | "resumeRequested" | "stopResume"
  > & { readonly design?: Pick<DesignView, "split"> | null },
  wait?: ContinuationHold | null,
): string {
  // 要件か設計のやり直しで足した実行と、モックアップの直しを頼んだ実行は、再開を押さずに、枠が空くと始まる。再開の文は、合わない。
  if (run.pauseReason === "requirements_redo") {
    return startingHint(wait, "要件の書き直し", "要件を書き直します");
  }
  if (run.pauseReason === "design_redo") {
    return startingHint(wait, "設計の書き直し", "設計を書き直します");
  }
  if (run.pauseReason === "mockup_redo") {
    return startingHint(wait, "モックアップの直し", "モックアップを直します");
  }
  // 承認した後は、人がすることがない。再開の文は、合わない。
  if (run.resumeRequested && isDecisionPauseReason(run.pauseReason)) {
    return startingHint(wait, "続き", "この回の続きから進めます");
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
    return designApprovalHint(run.design);
  }
  return "再開するとこの回の続きから進めます。";
}

// 設計の承認を待つ回の文。サブタスクに分ける設計では、この回は続かず、サブタスクの回が始まる。
function designApprovalHint(
  design: Pick<DesignView, "split"> | null | undefined,
): string {
  return design != null && proposesSplit(design)
    ? "設計を承認するとサブタスクに分けて進めます。"
    : "設計を承認するとこの回の続きから進めます。";
}

// 人がすることがなく、始まるのを待つ回の文。続きを止めているものがある間は、その理由を書く。
function startingHint(
  wait: ContinuationHold | null | undefined,
  subject: string,
  next: string,
): string {
  return wait == null
    ? `実行の枠が空いたら${next}。`
    : `${continuationWaitText(wait, subject)}。`;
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

/**
 * 一覧の行に、時刻とともに変わるものがあるか。あれば、分の境目ごとに描き直す。
 *
 * 実行の表示(`hasClockText`)のほか、開始日時を持つ着手待ちと保留のタスクも含む。時刻が来たら、読み直さなくても、予約から着手待ちへ移すため。
 *
 * @param item 行のタスク。
 */
export function hasClockRow(
  item: Pick<WorkItemSummary, "status" | "run" | "startAfter">,
): boolean {
  return (
    (item.run !== null && hasClockText(item.run)) ||
    (takesStartAfter(item.status) && item.startAfter != null)
  );
}
