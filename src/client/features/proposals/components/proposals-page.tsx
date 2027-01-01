import { Link } from "@tanstack/react-router";

import { Page } from "@/client/components/page";
import { Phrases } from "@/client/components/phrases";
import { WrappedText } from "@/client/components/wrapped-text";
import { ProposalSection } from "@/client/features/proposals/components/proposal-section";
import { useToggledSections } from "@/client/features/proposals/hooks/use-toggled-sections";
import { PROPOSALS_SCREEN } from "@/client/features/proposals/lib/proposal-path";
import { proposalListModel } from "@/client/features/proposals/lib/proposal-sections";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { STATS_QUALITY_SCREEN } from "@/client/lib/stats-path";
import type { AuditProposal } from "@/shared/api-types";

// 行き先がないので、候補がタスクにならないことの知らせ。
function NoDestinationNote() {
  return (
    <p className="pb-3 text-note text-pretty text-muted-foreground">
      <WrappedText text="設定の「提案のタスクの行き先」を選ぶと、次の監査の後にタスクになります。" />{" "}
      <Link
        to="/settings/review"
        className="rounded-sm font-medium whitespace-nowrap text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        レビューの設定を開く
      </Link>
    </p>
  );
}

/**
 * 提案の一覧。監査が挙げた案を、すべての期間について、状態ごとの区切りに分けて並べる。
 *
 * 何を並べるかは、`proposalListModel` が決める。ここは、決まったものを並べるだけである。
 * 人が決めることはない。繰り返し挙がった案は、ファクトリーがタスクにする。
 *
 * @param props.proposals すべての期間の案。サーバーが返した順。
 * @param props.enabled 設定の「マージした PR の監査」が入か。切のときの空の文を決める。
 * @param props.hasDestination 設定の行き先が使えるか。使えなければ、候補に、行き先を選ぶよう知らせる。
 */
export function ProposalsPage({
  proposals,
  enabled,
  hasDestination,
}: {
  proposals: readonly AuditProposal[];
  enabled: boolean;
  hasDestination: boolean;
}) {
  const { emptyText, sections } = proposalListModel({ proposals, enabled });
  const { isOpen, toggle } = useToggledSections();
  return (
    <Page
      back={STATS_QUALITY_SCREEN}
      title={PROPOSALS_SCREEN.title}
      pinsHeader={usePhoneWidth()}
    >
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
        >
          {section.id === "candidate" && !hasDestination && (
            <NoDestinationNote />
          )}
        </ProposalSection>
      ))}
    </Page>
  );
}
