import { useId, useState } from "react";

import {
  DisclosureBody,
  DisclosureButton,
} from "@/client/features/proposals/components/audit-disclosure";
import { AuditProposalRow } from "@/client/features/proposals/components/audit-proposal-row";
import { SECTION_HEADING_ATTRIBUTE } from "@/client/features/proposals/hooks/use-audit-focus";
import type {
  CollapsedSection,
  ProposalSection,
} from "@/client/features/proposals/lib/audit-view";
import type { AuditProposal } from "@/shared/api-types";

/**
 * 案の行を並べた一覧。並びは、渡された順のままにする。
 *
 * @param props.proposals 並べる案。
 * @param props.now 今の時刻。年を書くかを決めるのに使う。
 * @param props.section 並べる区画。見送った案の区画の行は、作業項目の操作を出さない。
 */
export function ProposalList({
  proposals,
  now,
  section,
}: {
  proposals: readonly AuditProposal[];
  now: Date;
  section: ProposalSection;
}) {
  return (
    <ul>
      {proposals.map((proposal) => (
        <AuditProposalRow
          key={proposal.number}
          proposal={proposal}
          now={now}
          section={section}
        />
      ))}
    </ul>
  );
}

/**
 * 畳んだ区画。既定では畳んで、一覧の下に置く。開くと、同じ行で、扱いを選び直せる。
 *
 * 作業項目にした案の区画と、見送った案の区画が使う。
 *
 * @param props.section 区画。行の作業項目の操作と、フォーカスの移し先が、これで決まる。
 * @param props.heading 区画の見出し(開閉のボタンの名前)。
 * @param props.proposals 区画の案。
 * @param props.now 今の時刻。
 * @param props.separated 上の区画との間に、区切りの線を引くか。
 */
export function CollapsedProposals({
  section,
  heading,
  proposals,
  now,
  separated,
}: {
  section: CollapsedSection;
  heading: string;
  proposals: readonly AuditProposal[];
  now: Date;
  separated: boolean;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className={separated ? "border-t border-border/60 pt-2" : "pt-2"}>
      <DisclosureButton
        label={heading}
        open={open}
        bodyId={bodyId}
        onToggle={() => setOpen((value) => !value)}
        {...{ [SECTION_HEADING_ATTRIBUTE]: section }}
      />
      <DisclosureBody bodyId={bodyId} show={open}>
        <ProposalList proposals={proposals} now={now} section={section} />
      </DisclosureBody>
    </div>
  );
}
