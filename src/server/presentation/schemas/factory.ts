import { z } from "zod";

import {
  HOLD_MAX_SECONDS,
  HOLD_MIN_SECONDS,
} from "@/server/domain/factory-hold";
import { pageLimit } from "@/server/presentation/schemas/common";
import { jstDay } from "@/server/presentation/schemas/metrics";

// 形だけを見る。範囲などの決まりは domain が見る。送った項目だけを変え、省いた項目は変えない。
// 数の項目は、型も domain に任せる(数でなければ invalid_value)。ここで数でないものを断ると、
// ほかの項目の範囲の誤りが返らず、画面が1回の保存で誤りをすべて出せないため。
// 項目が1つもない本文は、どの欄にも結べないので、`field` を空にする。
export const factorySettingsBody = z
  .object({
    autoRun: z.boolean().optional(),
    keepAwake: z.boolean().optional(),
    issueIntake: z.boolean().optional(),
    pullRequestReview: z.boolean().optional(),
    pullRequestReviewPosting: z.boolean().optional(),
    reviewDraft: z.unknown().optional(),
    reviewFindingFix: z.boolean().optional(),
    prePrReview: z.boolean().optional(),
    mergedAudit: z.boolean().optional(),
    mcpDocumentApproval: z.boolean().optional(),
    mcpResultAnswers: z.boolean().optional(),
    mcpWorkRequests: z.boolean().optional(),
    mcpGithubWrites: z.boolean().optional(),
    mcpWorkflowApproval: z.boolean().optional(),
    autoUpdate: z.boolean().optional(),
    autoUpdateIntervalHours: z.unknown().optional(),
    timeLimitMinutes: z.unknown().optional(),
    budgetUsd: z.unknown().optional(),
    usageThresholdPercent: z.unknown().optional(),
    weeklyUsageThresholdPercent: z.unknown().optional(),
    reviewBacklogLimit: z.unknown().optional(),
    parallelRuns: z.unknown().optional(),
    parallelWrites: z.unknown().optional(),
    parallelDockerRuns: z.unknown().optional(),
    canceledWorkDays: z.unknown().optional(),
    issueLabelPrefix: z.unknown().optional(),
    // 提案のタスクの行き先。組か null である。形とプロダクトの確かめは、domain とユースケースが見る。
    auditItemDestination: z.unknown().optional(),
    // モデルと effort は、値か null(渡さない)である。値の一覧は domain が見る。
    agentModel: z.unknown().optional(),
    agentEffort: z.unknown().optional(),
    reviewEffort: z.unknown().optional(),
    planModel: z.unknown().optional(),
    reviewModel: z.unknown().optional(),
    textModel: z.unknown().optional(),
    readinessModel: z.unknown().optional(),
    // コミットの署名。整え方と断る理由は domain が見る。
    commitSignature: z.unknown().optional(),
    // 工程ごとの上限。範囲は domain が見る。
    requirementsBudgetUsd: z.unknown().optional(),
    requirementsTimeMinutes: z.unknown().optional(),
    designBudgetUsd: z.unknown().optional(),
    designTimeMinutes: z.unknown().optional(),
    refutationBudgetUsd: z.unknown().optional(),
    refutationTimeMinutes: z.unknown().optional(),
    refutationAnswerBudgetUsd: z.unknown().optional(),
    refutationAnswerTimeMinutes: z.unknown().optional(),
    mockupBudgetUsd: z.unknown().optional(),
    mockupTimeMinutes: z.unknown().optional(),
    prePrReviewBudgetUsd: z.unknown().optional(),
    prePrReviewTimeMinutes: z.unknown().optional(),
    prePrReviewTotalBudgetUsd: z.unknown().optional(),
    prePrReviewTotalTimeMinutes: z.unknown().optional(),
    prePrFixBudgetUsd: z.unknown().optional(),
    prePrFixTimeMinutes: z.unknown().optional(),
    claimCheckBudgetUsd: z.unknown().optional(),
    claimCheckTimeMinutes: z.unknown().optional(),
    // 回数と件数の上限。範囲は domain が見る。
    findingFixLimit: z.unknown().optional(),
    rereviewLimit: z.unknown().optional(),
    ciFixLimit: z.unknown().optional(),
    automatedRevisionLimit: z.unknown().optional(),
    gateRedoLimit: z.unknown().optional(),
    mockupRedoLimit: z.unknown().optional(),
    mcpOpenItemLimit: z.unknown().optional(),
    issueOpenItemLimit: z.unknown().optional(),
    pullRequestOpenItemLimit: z.unknown().optional(),
    reportedInvestigationLimit: z.unknown().optional(),
    improvementOpenItemLimit: z.unknown().optional(),
    auditOpenItemLimit: z.unknown().optional(),
    auditDailySampleLimit: z.unknown().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    path: [],
  });

// 設定の履歴の問い合わせ。期間の決まりは `metricsQuery` と同じで、件数の上限を足す。
// 件数の決まりは、終わったタスクの一覧(`finishedWorkItemsQuery`)と同じである(`pageLimit`)。
export const settingChangesQuery = z
  .object({
    since: jstDay.optional(),
    until: jstDay.optional(),
    limit: pageLimit,
  })
  .refine(
    (query) =>
      query.since === undefined ||
      query.until === undefined ||
      query.since <= query.until,
    { path: ["until"] },
  );

// 新しい作業の開始を止める長さ。整数の秒で、範囲の外と数でないものは断る。
export const factoryHoldBody = z.object({
  seconds: z.number().int().min(HOLD_MIN_SECONDS).max(HOLD_MAX_SECONDS),
});
