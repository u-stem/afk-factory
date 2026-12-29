import type {
  AwayItemRow,
  AwayNotice,
  AwaySummary,
  AwayView,
} from "@/server/application/away-summary";
import {
  toChangeSummaryResponse,
  toRiskResponse,
} from "@/server/presentation/responses/runs";
import { toIsoOrNull } from "@/server/presentation/responses/time";

/**
 * 続いている離席の様子を、API の応答にする。
 *
 * @param view 離席の様子。
 */
export function toAwayViewResponse(view: AwayView) {
  return {
    id: view.id,
    startedAt: view.startedAt.toISOString(),
    // 終えるとき、離席が入れた自動進行を切に戻すか。画面の幕の注記が使う。
    turnsOffAutoRun: view.turnsOffAutoRun,
    counts: view.counts,
  };
}

function toAwayItemRowResponse(row: AwayItemRow) {
  return {
    workItemId: row.workItemId,
    number: row.number,
    title: row.title,
    kind: row.kind,
    status: row.status,
    productName: row.productName,
    pullRequest: row.pullRequest,
    changeSummary: toChangeSummaryResponse(row.changeSummary),
    risk: toRiskResponse(row.risk),
    contradicted: row.contradicted,
    failureKind: row.failureKind,
    pauseReason: row.pauseReason,
    postMergeProblem: row.postMergeProblem,
    splitParent: row.splitParent,
    at: toIsoOrNull(row.at),
  };
}

function toAwayNoticeResponse(notice: AwayNotice) {
  switch (notice.kind) {
    case "limit":
      return { kind: notice.kind, limitedMs: notice.limitedMs } as const;
    case "update":
      return { kind: notice.kind, from: notice.from, to: notice.to } as const;
    case "defect":
    case "proposal":
      return { kind: notice.kind, count: notice.count } as const;
    case "scheduled_checks":
      return { kind: notice.kind, counts: notice.counts } as const;
  }
}

/**
 * 終えた離席の要約を、API の応答にする。
 *
 * @param summary 離席の要約。
 */
export function toAwaySummaryResponse(summary: AwaySummary) {
  return {
    id: summary.id,
    startedAt: summary.startedAt.toISOString(),
    endedAt: summary.endedAt.toISOString(),
    turns: summary.turns.map(toAwayItemRowResponse),
    progress: summary.progress.map(toAwayItemRowResponse),
    notices: summary.notices.map(toAwayNoticeResponse),
    work: summary.work,
    transitions: summary.transitions,
  };
}
