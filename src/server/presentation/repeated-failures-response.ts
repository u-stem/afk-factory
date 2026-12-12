import type { RepeatedFailures } from "@/server/domain/repeated-failures";

/**
 * 繰り返している失敗の報告を、応答の形にする。
 *
 * 時刻は ISO の文字列にする。画面の API と MCP の入口が、同じ形を返す。
 *
 * @param report ユースケースの答え。
 */
export function toRepeatedFailuresResponse(report: RepeatedFailures) {
  return {
    threshold: report.threshold,
    groups: report.groups.map((group) => ({
      repository: group.repository,
      failureKind: group.failureKind,
      failedCheck: group.failedCheck,
      runCount: group.runCount,
      workItemCount: group.workItemCount,
      lastFailedAt: group.lastFailedAt.toISOString(),
      evidence: group.evidence.map((run) => ({
        workItemId: run.workItemId,
        runId: run.runId,
        attempt: run.attempt,
        startedAt: run.startedAt.toISOString(),
      })),
    })),
  };
}
