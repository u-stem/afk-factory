import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { Phrases } from "@/client/components/phrases";
import {
  DisclosureBody,
  DisclosureButton,
} from "@/client/features/proposals/components/audit-disclosure";
import { AuditProposalWorkItem } from "@/client/features/proposals/components/audit-proposal-work-item";
import { AuditTreatmentSelect } from "@/client/features/proposals/components/audit-treatment-select";
import { ROW_ATTRIBUTE } from "@/client/features/proposals/hooks/use-audit-focus";
import { useAuditTreatment } from "@/client/features/proposals/hooks/use-audit-treatment";
import {
  type EvidenceLine,
  evidenceLines,
  proposalAction,
  proposalFacts,
  type ProposalSection,
  type PullRequestView,
  treatmentTone,
} from "@/client/features/proposals/lib/audit-view";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
import { cn } from "@/client/lib/utils";
import type { AuditProposal } from "@/shared/api-types";

// 見直した PR。表し方は `evidenceLines` が決める。
function PullRequest({ view }: { view: PullRequestView }) {
  switch (view.kind) {
    case "none":
      return (
        <span className="text-muted-foreground">
          —<span className="sr-only">見直した PR はありません</span>
        </span>
      );
    case "text":
      return <span>{view.text}</span>;
    case "link":
      return <ExternalLink href={view.url}>{view.text}</ExternalLink>;
  }
}

// 根拠の1行。案を挙げた監査へのリンク、見直した PR、重さ、直す所、日時を、折り返せる1行に並べる。
function EvidenceItem({ line }: { line: EvidenceLine }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1 text-[13px]">
      <Link
        to="/items/$id"
        params={{ id: line.audit.id }}
        className={TEXT_LINK_CLASS_NAME}
      >
        {line.audit.text}
      </Link>
      <PullRequest view={line.pullRequest} />
      <span className="text-muted-foreground tabular-nums">
        {line.severity} · {line.fixTarget} ·{" "}
        <span className="whitespace-nowrap">{line.at}</span>
      </span>
    </li>
  );
}

/**
 * 改善案の画面の、案1つの行。
 *
 * 左に回数、真ん中に題と、番号、重さ、防げた段、最後に挙がった日、右に扱いの選択欄を置く。
 * 選択欄の下に、作業項目の操作を置く(`AuditProposalWorkItem`)。
 * 狭い幅では、選択欄と、その下の操作を、題の下へ移す。
 * 根拠(案を挙げた監査と、見直した PR)は、題の下の開閉の見出しで開く。見出しの位置は、右の操作の高さで変わらない。
 * 扱いは、選んだらすぐ見た目を変える(`useAuditTreatment`)。
 *
 * @param props.proposal 案。
 * @param props.now 今の時刻。年を書くかを決めるのに使う。
 * @param props.section 行を置く区画。見送った案の区画の行は、作業項目の操作を出さない。
 */
export function AuditProposalRow({
  proposal,
  now,
  section,
}: {
  proposal: AuditProposal;
  now: Date;
  section: ProposalSection;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const treatment = useAuditTreatment(proposal.number, proposal.treatment);
  const facts = proposalFacts(proposal, now, undefined);
  const tone = treatmentTone(treatment.value);
  // 選択欄と同じ、結果を待たずに替わる扱いで決める。ボタンが、選択欄と同時に出入りするため。
  const action = proposalAction({
    section,
    treatment: treatment.value,
    workItem: proposal.workItem,
    recurred: proposal.recurred,
    saving: treatment.saving,
  });
  return (
    <li
      {...{ [ROW_ATTRIBUTE]: proposal.number }}
      // 広い幅では、右の操作が2段にまたがる。操作の高さを下の段(1fr)に吸わせ、「根拠」を題のすぐ下に置くため。
      className="grid border-t border-border/60 py-3 first:border-t-0 @xl:grid-cols-[minmax(0,1fr)_auto] @xl:grid-rows-[auto_1fr] @xl:gap-x-4"
    >
      <div className="flex min-w-0 gap-3">
        <p className="w-10 shrink-0 text-right tabular-nums">
          <span className="text-lg leading-6 font-semibold">
            {proposal.count}
          </span>
          <span className="text-xs text-muted-foreground"> 回</span>
        </p>
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "text-sm leading-6 font-medium text-pretty",
              tone.titleMuted && "text-muted-foreground",
            )}
          >
            <Phrases text={proposal.title} />
          </p>
          <p className="text-[13px] text-muted-foreground">
            {facts.number}
            {facts.details.map((detail) => (
              <span key={detail}> · {detail}</span>
            ))}
          </p>
        </div>
      </div>
      <div className="mt-2 flex flex-col gap-1 pl-[3.25rem] @xl:col-start-2 @xl:row-span-2 @xl:row-start-1 @xl:mt-0 @xl:pl-0">
        <AuditTreatmentSelect
          number={proposal.number}
          value={treatment.value}
          bold={tone.selectBold}
          onChange={(next) => void treatment.choose(next)}
        />
        <AuditProposalWorkItem number={proposal.number} action={action} />
      </div>
      <div className="min-w-0 pl-[3.25rem] @xl:col-start-1 @xl:row-start-2">
        <DisclosureButton
          label="根拠"
          open={open}
          bodyId={bodyId}
          onToggle={() => setOpen((value) => !value)}
        />
        <DisclosureBody bodyId={bodyId} show={open}>
          <ul aria-label={`案 #${proposal.number} の根拠`} className="pt-1">
            {evidenceLines(proposal, now, undefined).map((line) => (
              <EvidenceItem key={line.audit.id} line={line} />
            ))}
          </ul>
        </DisclosureBody>
      </div>
    </li>
  );
}
