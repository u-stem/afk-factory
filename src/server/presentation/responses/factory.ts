import type { GetFactory } from "@/server/application/get-factory";
import type {
  GithubIntakeReadView,
  GithubIntakeView,
} from "@/server/application/github-intake-status";
import { COMMIT_TRAILER } from "@/server/domain/commit-signature";
import { DEFAULT_COUNT_LIMIT_SETTINGS } from "@/server/domain/count-limits";
import { ISSUE_LABEL_SUFFIX } from "@/server/domain/issue-label";
import {
  DEFAULT_STAGE_LIMIT_SETTINGS,
  STAGE_LIMIT_RANGES,
  STAGE_STARTS,
} from "@/server/domain/stage-limits";
import type { UpdateView } from "@/server/domain/update-run";
import type { UsageWindow } from "@/server/domain/usage-window";
import { toAwayViewResponse } from "@/server/presentation/responses/away";
import { toIsoOrNull } from "@/server/presentation/responses/time";

function toUsageWindowResponse(window: UsageWindow) {
  return {
    key: window.key,
    utilization: window.utilization,
    resetsAt: window.resetsAt.toISOString(),
  };
}

function toGithubIntakeReadResponse(view: GithubIntakeReadView) {
  return {
    enabled: view.enabled,
    reading: view.reading,
    held: view.held,
    lastReadAt: toIsoOrNull(view.lastReadAt),
    failed: view.failed,
    failures: view.failures,
  };
}

/**
 * Issue と PR の読み込みの様子を、応答の形にする。
 *
 * ファクトリーの状態(`GET /factory`)の `githubIntake` と、今すぐ読む操作(`POST /github-intake`)の答えが、同じ形を使う。
 *
 * @param view 読み込みの様子。
 * @returns 種類ごとの、入切、読んでいるか、止めが解けるまで読まないか、最後に読み終えた時刻(ISO の文字列)、読めなかったかと、読めなかったものと理由。
 */
export function toGithubIntakeResponse(view: GithubIntakeView) {
  return {
    issues: toGithubIntakeReadResponse(view.issues),
    pullRequests: toGithubIntakeReadResponse(view.pullRequests),
  };
}

/**
 * 更新の状態を、応答の形にする。間隔を待ち終わる時刻だけ、ISO の文字列にする。待つものがなければ、付けない。
 *
 * ファクトリーの状態(`GET /factory`)の `update` と、更新の予約(`POST /factory/update`)の答えが、同じ形を使う。
 *
 * @param update 更新の状態。
 * @returns 応答の `update`。
 */
export function toUpdateResponse(update: UpdateView) {
  if (update.kind === "failed") {
    const { automaticNext, ...failed } = update;
    return {
      ...failed,
      ...(automaticNext === undefined
        ? {}
        : {
            automaticNext: {
              tag: automaticNext.tag,
              notBefore: new Date(automaticNext.notBeforeMs).toISOString(),
            },
          }),
    };
  }
  if (update.kind !== "available") return update;
  const { automaticNotBeforeMs, ...available } = update;
  return {
    ...available,
    ...(automaticNotBeforeMs === undefined
      ? {}
      : { automaticNotBefore: new Date(automaticNotBeforeMs).toISOString() }),
  };
}

export function toFactoryResponse(factory: Awaited<ReturnType<GetFactory>>) {
  const { settings, login, usage } = factory;
  return {
    settings: {
      autoRun: settings.autoRun,
      keepAwake: settings.keepAwake,
      issueIntake: settings.issueIntake,
      pullRequestReview: settings.pullRequestReview,
      pullRequestReviewPosting: settings.pullRequestReviewPosting,
      reviewDraft: settings.reviewDraft,
      reviewFindingFix: settings.reviewFindingFix,
      prePrReview: settings.prePrReview,
      mergedAudit: settings.mergedAudit,
      mcpDocumentApproval: settings.mcpDocumentApproval,
      mcpResultAnswers: settings.mcpResultAnswers,
      mcpWorkRequests: settings.mcpWorkRequests,
      mcpGithubWrites: settings.mcpGithubWrites,
      mcpWorkflowApproval: settings.mcpWorkflowApproval,
      autoUpdate: settings.autoUpdate,
      autoUpdateIntervalHours: settings.autoUpdateIntervalHours,
      timeLimitMinutes: settings.timeLimitMinutes,
      budgetUsd: settings.budgetUsd,
      usageThresholdPercent: settings.usageThresholdPercent,
      weeklyUsageThresholdPercent: settings.weeklyUsageThresholdPercent,
      reviewBacklogLimit: settings.reviewBacklogLimit,
      parallelRuns: settings.parallelRuns,
      parallelWrites: settings.parallelWrites,
      parallelDockerRuns: settings.parallelDockerRuns,
      canceledWorkDays: settings.canceledWorkDays,
      issueLabelPrefix: settings.issueLabelPrefix,
      auditItemDestination: settings.auditItemDestination,
      agentModel: settings.agentModel,
      agentEffort: settings.agentEffort,
      reviewEffort: settings.reviewEffort,
      planModel: settings.planModel,
      reviewModel: settings.reviewModel,
      textModel: settings.textModel,
      readinessModel: settings.readinessModel,
      commitSignature: settings.commitSignature,
      // 工程ごとの上限。
      requirementsBudgetUsd: settings.requirementsBudgetUsd,
      requirementsTimeMinutes: settings.requirementsTimeMinutes,
      designBudgetUsd: settings.designBudgetUsd,
      designTimeMinutes: settings.designTimeMinutes,
      refutationBudgetUsd: settings.refutationBudgetUsd,
      refutationTimeMinutes: settings.refutationTimeMinutes,
      refutationAnswerBudgetUsd: settings.refutationAnswerBudgetUsd,
      refutationAnswerTimeMinutes: settings.refutationAnswerTimeMinutes,
      mockupBudgetUsd: settings.mockupBudgetUsd,
      mockupTimeMinutes: settings.mockupTimeMinutes,
      prePrReviewBudgetUsd: settings.prePrReviewBudgetUsd,
      prePrReviewTimeMinutes: settings.prePrReviewTimeMinutes,
      prePrReviewTotalBudgetUsd: settings.prePrReviewTotalBudgetUsd,
      prePrReviewTotalTimeMinutes: settings.prePrReviewTotalTimeMinutes,
      prePrFixBudgetUsd: settings.prePrFixBudgetUsd,
      prePrFixTimeMinutes: settings.prePrFixTimeMinutes,
      claimCheckBudgetUsd: settings.claimCheckBudgetUsd,
      claimCheckTimeMinutes: settings.claimCheckTimeMinutes,
      // 回数と件数の上限。
      findingFixLimit: settings.findingFixLimit,
      rereviewLimit: settings.rereviewLimit,
      ciFixLimit: settings.ciFixLimit,
      automatedRevisionLimit: settings.automatedRevisionLimit,
      gateRedoLimit: settings.gateRedoLimit,
      mockupRedoLimit: settings.mockupRedoLimit,
      mcpOpenItemLimit: settings.mcpOpenItemLimit,
      issueOpenItemLimit: settings.issueOpenItemLimit,
      pullRequestOpenItemLimit: settings.pullRequestOpenItemLimit,
      reportedInvestigationLimit: settings.reportedInvestigationLimit,
      improvementOpenItemLimit: settings.improvementOpenItemLimit,
      auditOpenItemLimit: settings.auditOpenItemLimit,
      auditDailySampleLimit: settings.auditDailySampleLimit,
    },
    // ラベルの名前の固定の末尾。設定ではないので、`settings` には入れない。画面が、接頭辞の欄に添えるために読む。
    issueLabelSuffix: ISSUE_LABEL_SUFFIX,
    // コミットの署名の既定の値。設定ではないので、`settings` には入れない。画面が、既定に戻すときに欄へ入れるために読む。
    defaultCommitSignature: COMMIT_TRAILER,
    // 工程ごとの上限の、既定の値と範囲と、工程を始めるのに要る残りの材料。画面が、変えた印、誤りの文、始められない組の知らせに使う。値を画面に写さないためである。
    limitDefaults: {
      values: DEFAULT_STAGE_LIMIT_SETTINGS,
      ranges: STAGE_LIMIT_RANGES,
      starts: STAGE_STARTS,
    },
    // 回数と件数の上限の、既定の値。画面が、変えた印と「既定に戻す」に使う。範囲は、断ったときの誤りが返す。
    countLimitDefaults: DEFAULT_COUNT_LIMIT_SETTINGS,
    login: {
      loggedIn: login.loggedIn,
      expiresAt: toIsoOrNull(login.expiresAt),
      command: login.command,
    },
    // 設定が codex のモデルを選んでいるときだけ持つ。
    codexLogin: factory.codexLogin,
    usage:
      usage === null
        ? null
        : {
            status: usage.status,
            resetsAt: toIsoOrNull(usage.resetsAt),
            limitType: usage.limitType,
            windows: usage.windows.map(toUsageWindowResponse),
          },
    usageBlockingWindow:
      factory.usageBlockingWindow === null
        ? null
        : toUsageWindowResponse(factory.usageBlockingWindow),
    running: factory.running,
    // 子のプロセスも含めて、何か動いているか。更新の前の確かめが読む。
    inFlight: factory.inFlight,
    // 新しい作業の開始を止めている期限。止めていなければ null。
    hold:
      factory.holdUntilMs === null
        ? null
        : { until: new Date(factory.holdUntilMs).toISOString() },
    idleReason: factory.idleReason,
    inReviewCount: factory.inReviewCount,
    pausedCount: factory.pausedCount,
    awaitingInputCount: factory.awaitingInputCount,
    gateReviewCount: factory.gateReviewCount,
    // 答えた後で、続きの枠を待っている止まりの数。画面が、読み直しを続けるかを決める。MCP の入口には出さない。
    inputQueuedCount: factory.inputQueuedCount,
    configsUnread: factory.configsUnread,
    usageLimitEndsAt:
      factory.usageLimitEndsAtMs === null
        ? null
        : new Date(factory.usageLimitEndsAtMs).toISOString(),
    fixLimit: factory.fixLimit,
    blocked: factory.blocked,
    attention: factory.attention,
    // 確認待ちのタスクの PR のうち、人が確かめられるようになったもの。`afktory wait` が、タスクを指さずに待つときと、`--for checkable` で待つときに読む。MCP の入口には出さない。
    checkablePullRequests: factory.checkablePullRequests,
    // 動いているサーバーの版。画面と `afktory version` が示す。コミットは、画面と端末が短く切って書く。
    version: { commit: factory.version.commit, tag: factory.version.tag },
    // 新しいリリースがあるかの状態。見張りが確かめた最後の結果で、設定の画面の「バージョン」の行だけが読む。MCP の入口には出さない。
    update: toUpdateResponse(factory.update),
    // ラベルを付けた Issue と PR の読み込みの様子。画面のタスクの一覧の「同期」が読む。MCP の入口の状態には出さない(今すぐ読むツールが返す)。
    githubIntake: toGithubIntakeResponse(factory.githubIntake),
    // 続いている離席の様子と、終えた離席があるか。画面の離席の幕と「おかえり」だけが読む。MCP の入口には出さない。
    away: factory.away === null ? null : toAwayViewResponse(factory.away),
    hasLastAway: factory.hasLastAway,
    // 入にした点検があるか、流している最中か。画面が、読み直しを続けるかを決める。MCP の入口には出さない。
    scheduledChecks: factory.scheduledChecks,
  };
}
