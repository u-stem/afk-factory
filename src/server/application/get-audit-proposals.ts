import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import {
  type AuditProposalReport,
  summarizeAuditProposals,
} from "@/server/domain/audit-proposal";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { MetricsScope } from "@/server/domain/metrics-scope";

export type GetAuditProposals = (
  period: MetricsPeriod,
  scope?: MetricsScope,
) => AuditProposalReport;

/**
 * 期間の、監査の提案の一覧を返すユースケースを作る。
 *
 * 読むだけで、何も書かず、タスクも作らない。
 *
 * @param deps 案の台帳を読む ports(`proposals`)。
 * @returns 期間と絞り込みを受け取り、監査の数と、回数の多い順の案を返す関数。
 */
export function createGetAuditProposals(deps: {
  readonly proposals: Pick<AuditProposalStore, "read" | "sources">;
}): GetAuditProposals {
  return (period, scope) =>
    summarizeAuditProposals({
      ...deps.proposals.read(period, scope),
      sources: deps.proposals.sources(),
    });
}
