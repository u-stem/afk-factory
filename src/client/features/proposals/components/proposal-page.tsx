import { DecisionPage } from "@/client/features/proposals/components/decision-page";
import {
  ProposalChips,
  ProposalFacts,
} from "@/client/features/proposals/components/proposal-facts";
import { ProposalProblems } from "@/client/features/proposals/components/proposal-problems";
import { useProposalActions } from "@/client/features/proposals/hooks/use-proposal-actions";
import { problemsOf } from "@/client/features/proposals/lib/proposal-problems";
import { sectionOf } from "@/client/features/proposals/lib/proposal-sections";
import type { AuditProposalDetail } from "@/shared/api-types";

/**
 * 提案1つの詳細。題は直し方で、本文に、起きた問題を並べる。
 *
 * @param props.makesAtOnce 設定の行き先が使えるか。使えれば、「タスクにする」で、すぐにタスクを作る。
 * @param props.now 今の時刻。年を書くかを決めるのに使う。
 */
export function ProposalPage({
  proposal,
  makesAtOnce,
  now,
}: {
  proposal: AuditProposalDetail;
  makesAtOnce: boolean;
  now: Date;
}) {
  const { number, title, treatment } = proposal;
  const control = useProposalActions({ number, treatment, makesAtOnce });
  return (
    <DecisionPage
      noun="提案"
      number={number}
      title={title}
      section={sectionOf(proposal)}
      control={control}
      facts={<ProposalFacts proposal={proposal} />}
      chips={<ProposalChips proposal={proposal} />}
    >
      <ProposalProblems view={problemsOf(proposal, now)} />
    </DecisionPage>
  );
}
