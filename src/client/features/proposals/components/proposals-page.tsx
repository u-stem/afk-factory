import { Page } from "@/client/components/page";
import { Phrases } from "@/client/components/phrases";
import { ProposalSection } from "@/client/features/proposals/components/proposal-section";
import { useListMemory } from "@/client/features/proposals/hooks/use-list-memory";
import { PROPOSALS_SCREEN } from "@/client/features/proposals/lib/proposal-path";
import { proposalListModel } from "@/client/features/proposals/lib/proposal-sections";
import type { AuditProposal } from "@/shared/api-types";

/**
 * 改善案の一覧。監査が挙げた案を、すべての期間について、決める順の区切りに分けて並べる。
 *
 * 何を並べるかは、`proposalListModel` が決める。ここは、決まったものを並べるだけである。
 * 決めるのは、案ごとの詳細(`ProposalPage`)である。
 *
 * @param props.proposals すべての期間の案。サーバーが返した順。
 * @param props.enabled 設定の「マージした PR の監査」が入か。切のときの空の文を決める。
 */
export function ProposalsPage({
  proposals,
  enabled,
}: {
  proposals: readonly AuditProposal[];
  enabled: boolean;
}) {
  const { emptyText, sections } = proposalListModel({ proposals, enabled });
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
