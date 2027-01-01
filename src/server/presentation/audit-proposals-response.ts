import type {
  AuditProposalDetail,
  AuditProposalReport,
} from "@/server/domain/audit-proposal";
import type { AuditProposalLinkedItem } from "@/server/domain/audit-proposal-standing";

// 結んだタスク。削除したタスクは、画面で開けないので、ないものとして返す。
function linkedItem(workItem: AuditProposalLinkedItem | null) {
  return workItem === null || workItem.deleted
    ? null
    : {
        id: workItem.id,
        number: workItem.number,
        status: workItem.status,
        finishedAt: workItem.finishedAt?.toISOString() ?? null,
      };
}

/**
 * 監査の提案の一覧を、画面の API の応答の形にする。
 *
 * 時刻は ISO の文字列にする。案の題は、監査のエージェントが書いた文である。
 * `state` は、案の状態(`AUDIT_PROPOSAL_STATES`)。`workItem` は、いちばん新しく結んだタスク。なければ null。
 * `recurrences` は、そのタスクが完了した後に始めた作業で、案が挙がった回数。画面と `afktory audits` が、同じ値を読む。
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
      state: proposal.state,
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
      workItem: linkedItem(proposal.workItem),
      recurrences: proposal.recurrences,
    })),
  };
}

/**
 * 監査の提案1つの詳細を、画面の API の応答の形にする。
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
    state: proposal.state,
    count: proposal.count,
    severity: proposal.severity,
    workItem: linkedItem(proposal.workItem),
    recurrences: proposal.recurrences,
    findings: proposal.findings.map((finding) => ({
      workItemId: finding.workItemId,
      workItemNumber: finding.workItemNumber,
      pullRequest: finding.pullRequest,
      severity: finding.severity,
      at: finding.at.toISOString(),
      text: finding.text,
      afterFix: finding.afterFix,
    })),
  };
}
