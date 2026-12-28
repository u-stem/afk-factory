import type { AuditProposalStore } from "@/server/application/ports/audit-proposal-store";
import { auditFindingProse } from "@/server/domain/audit-attribution";
import {
  type AuditProposalDetail,
  auditProposalDetail,
  inReadingOrder,
} from "@/server/domain/audit-proposal";

export type GetAuditProposal = (
  number: number,
) => AuditProposalDetail | undefined;

/**
 * 改善案1つを、案を挙げた指摘の文を添えて返すユースケースを作る。
 *
 * 読むだけで、何も書かない。指摘の文は、監査の報告から読む。読めない指摘は、文を null にして残す。
 * 指摘の文は、監査のエージェントが書いた文である。人の入口(画面)だけが呼ぶ。MCP の入口には渡さない(docs/development/entries.md)。
 *
 * @param deps 案の台帳を読む ports(`proposals`)。
 * @returns 案の番号を受け取り、詳細を返す関数。案がないか、指摘が1件も残っていなければ undefined を返す。
 */
export function createGetAuditProposal(deps: {
  readonly proposals: Pick<
    AuditProposalStore,
    "source" | "findingTexts" | "link"
  >;
}): GetAuditProposal {
  return (number) => {
    const source = deps.proposals.source(number);
    if (source === undefined) return undefined;
    const places = inReadingOrder(source.sightings);
    const texts = deps.proposals.findingTexts(
      places.map(({ workItemId, findingIndex, severity }) => ({
        workItemId,
        findingIndex,
        severity,
      })),
    );
    return auditProposalDetail({
      source,
      findings: places.map((place, index) => {
        const text = texts[index];
        return {
          place,
          text: text === undefined ? undefined : auditFindingProse(text),
        };
      }),
      link: deps.proposals.link(number),
    });
  };
}
