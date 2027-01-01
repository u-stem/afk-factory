import { Page } from "@/client/components/page";
import {
  ProposalChips,
  ProposalFacts,
  ProposalTitleNote,
} from "@/client/features/proposals/components/proposal-facts";
import { ProposalProblems } from "@/client/features/proposals/components/proposal-problems";
import { PROPOSALS_SCREEN } from "@/client/features/proposals/lib/proposal-path";
import { problemsOf } from "@/client/features/proposals/lib/proposal-problems";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import type { AuditProposalDetail } from "@/shared/api-types";

/**
 * 提案1つの詳細。題は直し方で、本文に、起きた問題を並べる。読むだけの画面である。
 *
 * 組み立ては、タスクの詳細と同じである。広い幅では、事実を右の欄に置く。スマホの幅では、見出しの下の札にする。
 *
 * @param props.now 今の時刻。年を書くかを決めるのに使う。
 */
export function ProposalPage({
  proposal,
  now,
}: {
  proposal: AuditProposalDetail;
  now: Date;
}) {
  const { number, title, state } = proposal;
  const onPhone = usePhoneWidth();
  return (
    <Page
      back={PROPOSALS_SCREEN}
      title={title}
      titleNote={<ProposalTitleNote number={number} state={state} />}
      underTitle={onPhone ? <ProposalChips proposal={proposal} /> : undefined}
      pinsHeader
      aside={onPhone ? undefined : <ProposalFacts proposal={proposal} />}
    >
      <div className={onPhone ? "mt-9" : "mt-3"}>
        <ProposalProblems view={problemsOf(proposal, now)} />
      </div>
    </Page>
  );
}
