import type { AuditProposalReport } from "@/server/domain/audit-proposal";

/**
 * 監査の改善の案の一覧を、画面の API の応答の形にする。
 *
 * 時刻は ISO の文字列にする。案の題は、監査のエージェントが書いた文である。
 * `workItem` は、案に結んだ、生きている作業項目のうち、いちばん新しいもの。なければ null。
 * `recurred` は、その項目が完了した後に、案が再び挙がったか。画面と `afkctl audits` が、同じ値を読む。
 *
 * @param report ユースケースの答え。
 */
export function toAuditProposalsResponse(report: AuditProposalReport) {
  return {
    audits: report.audits,
    proposals: report.proposals.map((proposal) => ({
      number: proposal.number,
      title: proposal.title,
      stage: proposal.stage,
      treatment: proposal.treatment,
      count: proposal.count,
      severity: proposal.severity,
      firstAt: proposal.firstAt.toISOString(),
      lastAt: proposal.lastAt.toISOString(),
      evidence: proposal.evidence.map((line) => ({
        workItemId: line.workItemId,
        workItemNumber: line.workItemNumber,
        pullRequest: line.pullRequest,
        severity: line.severity,
        fixTarget: line.fixTarget,
        at: line.at.toISOString(),
      })),
      workItem:
        proposal.workItem === null
          ? null
          : {
              id: proposal.workItem.id,
              number: proposal.workItem.number,
              status: proposal.workItem.status,
            },
      recurred: proposal.recurred,
    })),
  };
}
