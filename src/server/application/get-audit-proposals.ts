import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import {
  type AuditProposalReport,
  summarizeAuditProposals,
} from "@/server/domain/audit-proposal";
import type { MetricsPeriod } from "@/server/domain/metrics";

export type GetAuditProposals = (period: MetricsPeriod) => AuditProposalReport;

/**
 * 期間の、監査の提案の一覧を返すユースケースを作る。
 *
 * 読むだけで、何も書かず、タスクも作らない。
 *
 * @param deps 案の台帳を読む ports(`proposals`)。
 * @returns 期間を受け取り、監査の数と、回数の多い順の案を返す関数。
 */
export function createGetAuditProposals(deps: {
  readonly proposals: Pick<AuditProposalStore, "read" | "sources">;
}): GetAuditProposals {
  return (period) =>
    summarizeAuditProposals({
      ...deps.proposals.read(period),
      sources: deps.proposals.sources(),
    });
}
