import type {
  RepeatedFailureGroup,
  RepeatedFailures,
} from "@/server/domain/repeated-failures";

// 失敗した検証の名前を持たない、グループの項目。版は、ファクトリーが形を確かめた値なので、MCP の入口にも出す。
function toGroupFields(group: RepeatedFailureGroup) {
  return {
    repository: group.repository,
    failureKind: group.failureKind,
    runCount: group.runCount,
    workItemCount: group.workItemCount,
    lastFailedAt: group.lastFailedAt.toISOString(),
    claudeCodeVersions: group.claudeCodeVersions,
    evidence: group.evidence.map((run) => ({
      workItemId: run.workItemId,
      runId: run.runId,
      attempt: run.attempt,
      startedAt: run.startedAt.toISOString(),
    })),
  };
}

/**
 * 繰り返している失敗の報告を、画面の API の応答の形にする。
 *
 * 時刻は ISO の文字列にする。グループは、失敗した検証の名前(`failedCheck`)を持つ。
 *
 * @param report ユースケースの答え。
 */
export function toRepeatedFailuresResponse(report: RepeatedFailures) {
  return {
    threshold: report.threshold,
    groups: report.groups.map((group) => ({
      ...toGroupFields(group),
      failedCheck: group.failedCheck,
    })),
  };
}

/**
 * 繰り返している失敗の報告を、MCP の入口の結果の形にする。
 *
 * 時刻は ISO の文字列にする。グループは、失敗した検証の名前を持たない。
 * リポジトリが書いた名前を、別の Claude に渡さないためで、答えを渡す側も、名前で分けない(`Grouping`)。
 *
 * @param report ユースケースの答え。
 */
export function toRepeatedFailuresResult(report: RepeatedFailures) {
  return {
    threshold: report.threshold,
    groups: report.groups.map(toGroupFields),
  };
}
