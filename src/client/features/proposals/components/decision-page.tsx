import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react";

import { FloatingActions } from "@/client/components/floating-actions";
import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import {
  PROPOSAL_ACTION_ICONS,
  ProposalActionButtons,
} from "@/client/features/proposals/components/proposal-action-buttons";
import { ProposalTitleNote } from "@/client/features/proposals/components/proposal-facts";
import type { TreatmentActionControl } from "@/client/features/proposals/hooks/use-treatment-actions";
import {
  actionsOf,
  decidedName,
  type DecidedNoun,
  PROPOSAL_ACTION_KEYWORDS,
  PROPOSAL_ACTION_LABELS,
} from "@/client/features/proposals/lib/proposal-actions";
import { PROPOSALS_SCREEN } from "@/client/features/proposals/lib/proposal-path";
import type { ProposalSectionId } from "@/client/features/proposals/lib/proposal-sections";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";

/**
 * 案か不具合1つの詳細の枠。読んでから、タスクにするか、見送るかを決める。
 *
 * 組み立ては、タスクの詳細と同じである。広い幅では、操作を上の帯の右に、事実を右の欄に置く。
 * スマホの幅では、操作を下の帯の上に浮かせ、事実を見出しの下の札にする。
 *
 * @param props.section 一覧で置く区切り。選べる操作も決める。
 * @param props.facts 広い幅で、右の欄に置く事実。
 * @param props.chips スマホの幅で、見出しの下に並べる事実。
 * @param props.children 本文。
 */
export function DecisionPage({
  noun,
  number,
  title,
  section,
  control,
  facts,
  chips,
  children,
}: {
  noun: DecidedNoun;
  number: number;
  title: string;
  section: ProposalSectionId;
  control: TreatmentActionControl;
  facts: ReactNode;
  chips: ReactNode;
  children: ReactNode;
}) {
  const onPhone = usePhoneWidth();
  const actions = actionsOf(section);
  // コマンドは、選べる操作が変わったときだけ作り直す。始める関数は、描くたびに変わるので、最新のものを ref から読む。
  const start = useRef(control.start);
  useLayoutEffect(() => {
    start.current = control.start;
  });
  const commands = useMemo<PageCommandGroup>(
    () => ({
      heading: `この${noun}`,
      commands: actionsOf(section).map((action) => ({
        id: action,
        label: PROPOSAL_ACTION_LABELS[action],
        icon: PROPOSAL_ACTION_ICONS[action],
        keywords: PROPOSAL_ACTION_KEYWORDS[action],
        movesFocus: true,
        onSelect: () => start.current(action),
      })),
    }),
    [noun, section],
  );
  return (
    <Page
      back={PROPOSALS_SCREEN}
      title={title}
      titleNote={
        <ProposalTitleNote name={decidedName(noun, number)} section={section} />
      }
      underTitle={onPhone ? chips : undefined}
      pinsHeader
      aside={onPhone ? undefined : facts}
      toolbar={
        onPhone ? undefined : (
          <div className="flex items-center gap-1">
            <ProposalActionButtons actions={actions} control={control} />
          </div>
        )
      }
      commands={commands}
    >
      <div className={onPhone ? "mt-9" : "mt-3"}>{children}</div>
      {onPhone && (
        <FloatingActions label={`この${noun}の操作`}>
          <ProposalActionButtons actions={actions} control={control} floating />
        </FloatingActions>
      )}
    </Page>
  );
}
