import { Page } from "@/client/components/page";
import { Phrases } from "@/client/components/phrases";
import { ProposalSection } from "@/client/features/proposals/components/proposal-section";
import { useListMemory } from "@/client/features/proposals/hooks/use-list-memory";
import { PROPOSALS_SCREEN } from "@/client/features/proposals/lib/proposal-path";
import { proposalListModel } from "@/client/features/proposals/lib/proposal-sections";
import type { AuditDefect, AuditProposal } from "@/shared/api-types";

/**
 * 提案の一覧。監査が見つけた不具合と、監査が挙げた案を、すべての期間について、決める順の区切りに分けて並べる。
 *
 * 何を並べるかは、`proposalListModel` が決める。ここは、決まったものを並べるだけである。
 * 決めるのは、それぞれの詳細(`DefectPage`、`ProposalPage`)である。
 *
 * @param props.proposals すべての期間の案。サーバーが返した順。
 * @param props.defects すべての期間の不具合。サーバーが返した順。
 * @param props.enabled 設定の「マージした PR の監査」が入か。切のときの空の文を決める。
 */
export function ProposalsPage({
  proposals,
  defects,
  enabled,
}: {
  proposals: readonly AuditProposal[];
  defects: readonly AuditDefect[];
  enabled: boolean;
}) {
  const { emptyText, sections } = proposalListModel({
    proposals,
    defects,
    enabled,
  });
  const { isOpen, toggle, arrivals } = useListMemory(sections);
  return (
    <Page title={PROPOSALS_SCREEN.title}>
      {emptyText !== undefined && (
        <p className="pt-16 pb-4 text-center text-sm text-pretty text-muted-foreground">
          <Phrases text={emptyText} />
        </p>
      )}
      {sections.map((section) => (
        <ProposalSection
          key={section.id}
          section={section}
          open={isOpen(section)}
          onToggle={() => toggle(section.id)}
          arrivals={arrivals}
        />
      ))}
    </Page>
  );
}
