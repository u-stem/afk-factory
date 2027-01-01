import { Link } from "@tanstack/react-router";

import {
  FACT_CHIP,
  FactChip,
  FactChips,
  PRESSABLE_FACT_CHIP,
} from "@/client/components/fact-chip";
import { Property, PropertyList } from "@/client/components/property-list";
import { STATE_ICONS } from "@/client/features/proposals/components/section-icons";
import {
  preventedText,
  severityText,
} from "@/client/features/proposals/lib/proposal-sections";
import { cn } from "@/client/lib/utils";
import type {
  AuditProposalDetail,
  AuditProposalState,
} from "@/shared/api-types";
import {
  AUDIT_PROPOSAL_STATE_LABELS,
  AUDIT_SEVERITY_LABELS,
  recurrencesText,
} from "@/shared/audit-proposal-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

// ラベルの強さ。決め終えた案は控えめにする。タスクの状態のラベルと同じ段階である。
const TONES = {
  candidate: "border-foreground/45 text-foreground",
  linked: "border-transparent bg-muted text-muted-foreground",
  once: "border-foreground/45 text-foreground",
  dismissed: "border-transparent bg-muted text-muted-foreground",
} as const satisfies Record<AuditProposalState, string>;

/**
 * 詳細の題の上に添える1行。呼び方と、案の状態のラベルを並べる。
 *
 * 呼び方に「提案」を付けるのは、題が、起きた問題ではなく、直し方であることを伝えるためである。
 */
export function ProposalTitleNote({
  number,
  state,
}: {
  number: number;
  state: AuditProposalState;
}) {
  const Icon = STATE_ICONS[state];
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-note">
      <span className="font-medium tabular-nums">提案 #{number}</span>
      <span
        className={cn(
          "inline-flex h-6 items-center gap-1.25 rounded-full border pr-2.5 pl-2 text-xs font-medium whitespace-nowrap",
          TONES[state],
        )}
      >
        <Icon aria-hidden="true" className="size-3.25" />
        {AUDIT_PROPOSAL_STATE_LABELS[state]}
      </span>
    </div>
  );
}

type LinkedWorkItem = AuditProposalDetail["workItem"];

// 作ったタスクへのリンク。右の欄に置く。
function WorkItemFact({ workItem }: { workItem: LinkedWorkItem }) {
  if (workItem === null) return null;
  return (
    <Property label="タスク">
      <span className="flex min-w-0 items-baseline gap-2">
        <Link
          to="/items/$id"
          params={{ id: workItem.id }}
          data-return-focus={`/items/${workItem.id}`}
          className="rounded-sm font-medium tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {workItemRef(workItem.number)}
        </Link>
        <span className="truncate text-muted-foreground">
          {STATUS_LABELS[workItem.status]}
        </span>
      </span>
    </Property>
  );
}

// 作ったタスクへのリンク。スマホの幅の札にする。
function WorkItemChip({ workItem }: { workItem: LinkedWorkItem }) {
  if (workItem === null) return null;
  return (
    <li>
      <Link
        to="/items/$id"
        params={{ id: workItem.id }}
        data-return-focus={`/items/${workItem.id}`}
        className={cn(FACT_CHIP, PRESSABLE_FACT_CHIP)}
      >
        {workItemRef(workItem.number)} {STATUS_LABELS[workItem.status]}
      </Link>
    </li>
  );
}

type Facts = Pick<
  AuditProposalDetail,
  "count" | "recurrences" | "severity" | "stage" | "workItem"
>;

/** 広い幅で、右の欄に置く、案の事実。 */
export function ProposalFacts({ proposal }: { proposal: Facts }) {
  const { count, recurrences, severity, stage, workItem } = proposal;
  return (
    <PropertyList>
      <Property label="回数">
        <span className="tabular-nums">
          {count}回
          {recurrences > 0 && (
            <span className="ml-2 text-muted-foreground">
              {recurrencesText(recurrences)}
            </span>
          )}
        </span>
      </Property>
      <Property label="重さ">{AUDIT_SEVERITY_LABELS[severity]}</Property>
      <Property label="防げた段">{stage}</Property>
      <WorkItemFact workItem={workItem} />
    </PropertyList>
  );
}

/** スマホの幅で、見出しの下に並べる、案の事実の札。右の欄の代わりである。 */
export function ProposalChips({ proposal }: { proposal: Facts }) {
  const { count, recurrences, severity, workItem } = proposal;
  const prevented = preventedText(proposal.stage);
  return (
    <div className="mt-3.5">
      <FactChips label="回数、重さ、防げた段など">
        <FactChip>
          {recurrences > 0 ? recurrencesText(recurrences) : `${count}回`}
        </FactChip>
        <FactChip>{severityText(severity)}</FactChip>
        {prevented !== undefined && <FactChip>{prevented}</FactChip>}
        <WorkItemChip workItem={workItem} />
      </FactChips>
    </div>
  );
}
