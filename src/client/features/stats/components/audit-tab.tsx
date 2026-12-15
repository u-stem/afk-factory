import { useId, useState } from "react";

import { Phrases } from "@/client/components/phrases";
import {
  DisclosureBody,
  DisclosureButton,
} from "@/client/features/stats/components/audit-disclosure";
import { AuditProposalRow } from "@/client/features/stats/components/audit-proposal-row";
import { DetailRows } from "@/client/features/stats/components/stat-details";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import {
  auditCountGroup,
  auditEmptyText,
  dismissedHeading,
  proposalGroups,
} from "@/client/features/stats/lib/audit-view";
import type { AuditProposal, AuditProposals } from "@/shared/api-types";

function ProposalList({
  proposals,
  now,
}: {
  proposals: readonly AuditProposal[];
  now: Date;
}) {
  return (
    <ul>
      {proposals.map((proposal) => (
        <AuditProposalRow key={proposal.number} proposal={proposal} now={now} />
      ))}
    </ul>
  );
}

// 見送った案の区画。既定では畳んで、一覧の下に置く。開くと、同じ行で、扱いを選び直せる。
function DismissedProposals({
  proposals,
  now,
  separated,
}: {
  proposals: readonly AuditProposal[];
  now: Date;
  separated: boolean;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className={separated ? "border-t border-border/60 pt-2" : "pt-2"}>
      <DisclosureButton
        label={dismissedHeading(proposals.length)}
        open={open}
        bodyId={bodyId}
        onToggle={() => setOpen((value) => !value)}
      />
      <DisclosureBody bodyId={bodyId} show={open}>
        <ProposalList proposals={proposals} now={now} />
      </DisclosureBody>
    </div>
  );
}

/**
 * 「監査」のタブの本文。期間の監査の数と、監査が挙げた改善の案の一覧を並べる。
 *
 * 案は、サーバーが返した順(回数の多い順、同じなら最後が新しい順)に並べる。
 * 見送った案は、一覧の下の、畳んだ区画に置く。
 * 案が1件もなければ、一覧の代わりに、そのことを1文で出す。
 * 最初の節の上の余白(`mt-9`)は、枠(`StatsPage`)の余白が取っているので、重ねない。
 *
 * @param props.report 期間の、監査の数と案。
 * @param props.enabled 設定の「マージした PR の監査」が入か。切のときの空の文を決める。
 * @param props.now 今の時刻。年を書くかを決めるのに使う。
 */
export function AuditTab({
  report,
  enabled,
  now,
}: {
  report: AuditProposals;
  enabled: boolean;
  now: Date;
}) {
  const groups = proposalGroups(report.proposals);
  const counts = auditCountGroup(report.audits);
  return (
    <>
      {/* 広い幅では、明細の1列と同じ幅にする。名前と値が、画面の端まで離れないようにするため。 */}
      <StatsSection
        title={counts.title}
        className="mt-0 @3xl:w-[calc(50%-1.5rem)]"
      >
        <DetailRows rows={counts.rows} />
      </StatsSection>
      <StatsSection title="改善の案">
        {report.proposals.length === 0 ? (
          <p className="pt-8 pb-4 text-center text-sm text-pretty text-muted-foreground">
            <Phrases
              text={auditEmptyText({
                enabled,
                auditTotal: report.audits.total,
              })}
            />
          </p>
        ) : (
          <>
            {groups.live.length > 0 && (
              <ProposalList proposals={groups.live} now={now} />
            )}
            {groups.dismissed.length > 0 && (
              <DismissedProposals
                proposals={groups.dismissed}
                now={now}
                separated={groups.live.length > 0}
              />
            )}
          </>
        )}
      </StatsSection>
    </>
  );
}
