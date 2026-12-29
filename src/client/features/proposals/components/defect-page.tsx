import { ChevronRightIcon } from "lucide-react";
import { m } from "motion/react";
import { useId, useState } from "react";

import { DisclosureBody } from "@/client/components/disclosure";
import { PathText } from "@/client/components/path-text";
import { DecisionPage } from "@/client/features/proposals/components/decision-page";
import {
  ProblemExplanation,
  ProblemSource,
} from "@/client/features/proposals/components/problem-text";
import {
  DefectChips,
  DefectFacts,
} from "@/client/features/proposals/components/proposal-facts";
import { useDefectActions } from "@/client/features/proposals/hooks/use-defect-actions";
import { defectTextOf } from "@/client/features/proposals/lib/audit-defects";
import { problemSourceOf } from "@/client/features/proposals/lib/problem-source";
import { defectSectionOf } from "@/client/features/proposals/lib/proposal-sections";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import type { AuditDefectDetail } from "@/shared/api-types";

// 根拠と直し方、根拠のファイル。監査のエージェントが書いた文である。
function Evidence({
  id,
  text,
  references,
}: {
  id: string;
  text: string;
  references: readonly string[];
}) {
  return (
    <>
      <ProblemExplanation id={id} body={text} size="body" />
      {references.length > 0 && (
        <ul
          aria-label="根拠のファイル"
          className="mt-3 flex flex-col gap-1 font-mono text-xs/5 text-muted-foreground"
        >
          {references.map((reference, index) => (
            // 並びは変わらないので、位置を key にしてよい。
            <li key={`${index}-${reference}`} className="min-w-0 wrap-anywhere">
              <PathText text={reference} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// 根拠を畳んだ見出し。決めるのに要るのは、何に困るかで、根拠は確かめたいときだけ読むため。
function FoldedEvidence(props: {
  id: string;
  text: string;
  references: readonly string[];
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <section className="mt-6">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className="-ml-2 flex h-9 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <m.span
            aria-hidden="true"
            className="inline-flex"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-4" />
          </m.span>
          根拠と直し方
        </button>
      </h2>
      <DisclosureBody bodyId={bodyId} show={open}>
        <div className="pt-2">
          <Evidence {...props} />
        </div>
      </DisclosureBody>
    </section>
  );
}

/**
 * 監査が見つけた不具合1件の詳細。題と最初の段落で、どんなときに誰が何に困るかを伝える。
 *
 * 根拠と直し方は畳む。最初の段落を分けられない本文は、畳まずに、すべて見せる。
 *
 * @param props.now 今の時刻。年を書くかを決めるのに使う。
 */
export function DefectPage({
  defect,
  now,
}: {
  defect: AuditDefectDetail;
  now: Date;
}) {
  const { number, title, references } = defect;
  const { summary, evidence } = defectTextOf(defect.body);
  const id = String(number);
  return (
    <DecisionPage
      noun="不具合"
      number={number}
      title={title}
      section={defectSectionOf(defect)}
      control={useDefectActions(defect)}
      facts={<DefectFacts defect={defect} />}
      chips={<DefectChips defect={defect} />}
    >
      {summary === undefined ? (
        <Evidence id={id} text={evidence} references={references} />
      ) : (
        <ProblemExplanation id={id} body={summary} size="body" />
      )}
      <div className="mt-3">
        <ProblemSource source={problemSourceOf(defect, now)} />
      </div>
      {summary !== undefined && (evidence !== "" || references.length > 0) && (
        <FoldedEvidence id={id} text={evidence} references={references} />
      )}
    </DecisionPage>
  );
}
