import type {
  AuditProposalDetail,
  AuditProposalReport,
} from "@/server/domain/audit-proposal";

/**
 * 監査の改善案の一覧を、画面の API の応答の形にする。
 *
 * 時刻は ISO の文字列にする。案の題は、監査のエージェントが書いた文である。
 * `workItem` は、案に結んだ、生きているタスクのうち、いちばん新しいもの。なければ null。
 * `recurrences` は、そのタスクが完了した後に、案が挙がった回数。画面と `afkctl audits` が、同じ値を読む。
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
      recurrences: proposal.recurrences,
    })),
  };
}

/**
 * 監査の改善案1つの詳細を、画面の API の応答の形にする。
 *
 * 時刻は ISO の文字列にする。題と、指摘の文(`text`)は、監査のエージェントが書いた文である。
 * `workItem.finishedAt` は、画面が、直した時を、指摘の並びの中に示すのに使う。
 *
 * @param proposal ユースケースの答え。
 */
export function toAuditProposalResponse(proposal: AuditProposalDetail) {
  return {
    number: proposal.number,
    title: proposal.title,
    stage: proposal.stage,
    treatment: proposal.treatment,
    count: proposal.count,
    severity: proposal.severity,
    workItem:
      proposal.workItem === null
        ? null
        : {
            id: proposal.workItem.id,
            number: proposal.workItem.number,
            status: proposal.workItem.status,
            finishedAt: proposal.workItem.finishedAt?.toISOString() ?? null,
          },
    recurrences: proposal.recurrences,
    findings: proposal.findings.map((finding) => ({
      workItemId: finding.workItemId,
      workItemNumber: finding.workItemNumber,
      pullRequest: finding.pullRequest,
      severity: finding.severity,
      at: finding.at.toISOString(),
      text: finding.text,
    })),
  };
}
