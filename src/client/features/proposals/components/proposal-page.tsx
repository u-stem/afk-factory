import { useLayoutEffect, useMemo, useRef } from "react";

import { FloatingActions } from "@/client/components/floating-actions";
import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import {
  PROPOSAL_ACTION_ICONS,
  ProposalActionButtons,
} from "@/client/features/proposals/components/proposal-action-buttons";
import {
  ProposalChips,
  ProposalFacts,
  ProposalTitleNote,
} from "@/client/features/proposals/components/proposal-facts";
import { ProposalProblems } from "@/client/features/proposals/components/proposal-problems";
import { useProposalActions } from "@/client/features/proposals/hooks/use-proposal-actions";
import {
  actionsOf,
  PROPOSAL_ACTION_KEYWORDS,
  PROPOSAL_ACTION_LABELS,
  proposalName,
} from "@/client/features/proposals/lib/proposal-actions";
import { PROPOSALS_SCREEN } from "@/client/features/proposals/lib/proposal-path";
import { problemsOf } from "@/client/features/proposals/lib/proposal-problems";
import { sectionOf } from "@/client/features/proposals/lib/proposal-sections";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import type { AuditProposalDetail } from "@/shared/api-types";

/**
 * 提案1つの詳細。題は直し方で、本文に、起きた問題を並べる。読んでから、タスクにするか、見送るかを決める。
 *
 * 組み立ては、タスクの詳細と同じである。広い幅では、操作を上の帯の右に、事実を右の欄に置く。
 * スマホの幅では、操作を下の帯の上に浮かせ、事実を見出しの下の札にする。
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
  const section = sectionOf(proposal);
  const onPhone = usePhoneWidth();
  const actions = actionsOf(section);
  // コマンドは、選べる操作が変わったときだけ作り直す。始める関数は、描くたびに変わるので、最新のものを ref から読む。
  const start = useRef(control.start);
  useLayoutEffect(() => {
    start.current = control.start;
  });
  const commands = useMemo<PageCommandGroup>(
    () => ({
      heading: "この提案",
      commands: actionsOf(section).map((action) => ({
        id: action,
        label: PROPOSAL_ACTION_LABELS[action],
        icon: PROPOSAL_ACTION_ICONS[action],
        keywords: PROPOSAL_ACTION_KEYWORDS[action],
        movesFocus: true,
        onSelect: () => start.current(action),
      })),
    }),
    [section],
  );
  return (
    <Page
      back={PROPOSALS_SCREEN}
      title={title}
      titleNote={
        <ProposalTitleNote name={proposalName(number)} section={section} />
      }
      underTitle={onPhone ? <ProposalChips proposal={proposal} /> : undefined}
      pinsHeader
      aside={onPhone ? undefined : <ProposalFacts proposal={proposal} />}
      toolbar={
        onPhone ? undefined : (
          <div className="flex items-center gap-1">
            <ProposalActionButtons actions={actions} control={control} />
          </div>
        )
      }
      commands={commands}
    >
      <div className={onPhone ? "mt-9" : "mt-3"}>
        <ProposalProblems view={problemsOf(proposal, now)} />
      </div>
      {onPhone && (
        <FloatingActions label="この提案の操作">
          <ProposalActionButtons actions={actions} control={control} floating />
        </FloatingActions>
      )}
    </Page>
  );
}
