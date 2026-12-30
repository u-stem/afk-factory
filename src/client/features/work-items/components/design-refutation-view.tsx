import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Fragment, type ReactNode } from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import { RenderGuard } from "@/client/components/render-guard";
import { LimitPlaceNote } from "@/client/features/work-items/components/limit-place-note";
import {
  MetaLine,
  MetaPart,
} from "@/client/features/work-items/components/meta-line";
import { FixReply } from "@/client/features/work-items/components/review-result-view";
import type { DesignDisclosure } from "@/client/features/work-items/hooks/use-design-disclosure";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import {
  type DesignRefutationView,
  dropReasonText,
  leftMustObjections,
  objectionEvidenceText,
  objectionSubjectText,
  type ObjectionView,
  otherObjectionsText,
  REFUTATION_TEXTS,
  refutationLimitPlaceText,
  refutationResultText,
} from "@/shared/design-refutation-text";
import { REVIEW_FINDING_LABEL_TEXT } from "@/shared/review-report-text";

// 反論と、その番号。番号は、`afktory show` と、設計をやり直す頼みの番号と同じである。人が注文で反論を指せるように出す。
type NumberedObjection = {
  readonly number: number;
  readonly objection: ObjectionView;
};

// 反論1件。印と指す所と答え、番号と題、本文、証拠、答えの理由の順に、開いたまま出す。
// 字組みは、レビューの指摘(`CompactFinding`)に揃える。文はエージェントが書いたので、本文と理由は、安全な経路の Markdown で出す。
function ObjectionItem({ number, objection }: NumberedObjection) {
  const { label, about, title, body, evidence, answer } = objection;
  return (
    <li>
      <p className="text-xs/5 text-muted-foreground">
        <MetaLine>
          <MetaPart first>
            <span className="font-medium text-foreground">
              {REVIEW_FINDING_LABEL_TEXT[label]}
            </span>
          </MetaPart>
          <MetaPart>{objectionSubjectText(about)}</MetaPart>
          <MetaPart>
            <span className="font-medium text-foreground">
              {answer === null
                ? REFUTATION_TEXTS.unanswered
                : REFUTATION_TEXTS.answers[answer.status]}
            </span>
          </MetaPart>
        </MetaLine>
      </p>
      <p className="mt-0.5 text-sm/6 font-medium text-pretty wrap-anywhere">
        <span className="text-muted-foreground tabular-nums">{number}. </span>
        {title}
      </p>
      <div className="mt-1">
        <RenderGuard
          resetKey={body}
          fallback={
            <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
              {body}
            </p>
          }
        >
          <AgentMarkdown source={body} headingBase={4} size="card" />
        </RenderGuard>
      </div>
      <p className="mt-2 text-xs/5 wrap-anywhere text-muted-foreground">
        {REFUTATION_TEXTS.evidence}:{" "}
        {evidence.map((one, index) => (
          // 同じ反論からは、いつも同じ並びになるので、位置を key にしてよい。
          <Fragment key={`${index}-${objectionEvidenceText(one)}`}>
            {index > 0 && "、"}
            {one.kind === "code" ? (
              <span className="font-mono">
                <PathText text={objectionEvidenceText(one)} />
              </span>
            ) : (
              objectionEvidenceText(one)
            )}
          </Fragment>
        ))}
      </p>
      {answer !== null && (
        <FixReply
          caption={REFUTATION_TEXTS.reasons[answer.status]}
          reply={answer.reason}
        />
      )}
    </li>
  );
}

function ObjectionList({
  objections,
}: {
  objections: readonly NumberedObjection[];
}) {
  return objections.length === 0 ? null : (
    <ul className="space-y-5">
      {objections.map(({ number, objection }) => (
        <ObjectionItem key={number} number={number} objection={objection} />
      ))}
    </ul>
  );
}

// 受け取らなかった反論。印と題と、受け取らなかった理由だけを出す。
function DroppedList({
  dropped,
}: {
  dropped: DesignRefutationView["dropped"];
}) {
  return dropped.length === 0 ? null : (
    <div>
      <p className="text-xs text-muted-foreground">
        {REFUTATION_TEXTS.dropped}
      </p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm/relaxed marker:text-muted-foreground">
        {dropped.map(({ label, title, reason }, index) => (
          <li key={`${index}-${title}`} className="wrap-anywhere">
            {REVIEW_FINDING_LABEL_TEXT[label]} {title}
            <span className="text-muted-foreground">
              （{dropReasonText(reason)}）
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * 設計の反証。設計の中身の最後に出す。
 *
 * 結果の1行は、ファクトリーが数えた件数と、決めた理由だけである(`refutationResultText`)。
 * 直されずに残った MUST の反論は、設計を承認する前に読むものなので、開いたまま出す。
 * ほかの反論と、受け取らなかった反論は、門の画面が長くなりすぎないよう、1行に畳む。残った MUST がなければ、結果の1行が、その行になる。
 * 開閉は、分ける案のサブタスクと同じ部品と動きである。
 *
 * @param props `refutation` は、反証の記録。反証より前に書いた設計では null。`disclosure` は、畳んだ反論の開閉(`useDesignDisclosure`)。
 */
export function DesignRefutationContent({
  refutation,
  disclosure,
}: {
  refutation: DesignRefutationView | null;
  disclosure: DesignDisclosure;
}) {
  const leftMust = leftMustObjections(refutation);
  const numbered = (refutation?.objections ?? []).map((objection, index) => ({
    number: index + 1,
    objection,
  }));
  const left = numbered.filter(({ objection }) => leftMust.includes(objection));
  const others = numbered.filter(
    ({ objection }) => !leftMust.includes(objection),
  );
  const dropped = refutation?.dropped ?? [];
  const result = refutationResultText(refutation);
  const folds = others.length + dropped.length > 0;
  return (
    <div>
      <p className="text-xs text-muted-foreground">{REFUTATION_TEXTS.label}</p>
      {(left.length > 0 || !folds) && (
        <p className="mt-0.5 text-sm/relaxed">
          <Phrases text={result} />
        </p>
      )}
      <LimitPlaceNote text={refutationLimitPlaceText(refutation)} />
      {left.length > 0 && (
        <div className="mt-3 mb-3">
          <ObjectionList objections={left} />
        </div>
      )}
      {folds && (
        <Fold
          text={
            left.length > 0
              ? otherObjectionsText(others.length, dropped.length)
              : result
          }
          disclosure={disclosure}
        >
          <ObjectionList objections={others} />
          <DroppedList dropped={dropped} />
        </Fold>
      )}
    </div>
  );
}

// 押すと、下に中身を開く1行。
function Fold({
  text,
  disclosure,
  children,
}: {
  text: string;
  disclosure: DesignDisclosure;
  children: ReactNode;
}) {
  const open = disclosure.isOpen("refutation");
  const bodyId = disclosure.bodyIdOf("refutation");
  return (
    <div className="mt-1">
      <div className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={disclosure.toggleOf("refutation")}
          className="group/row flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
        >
          <span className="min-w-0 flex-1 text-sm/5 text-pretty">
            <Phrases text={text} />
          </span>
          <m.span
            aria-hidden="true"
            className="inline-flex h-5 shrink-0 items-center text-muted-foreground"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-4" />
          </m.span>
        </button>
      </div>
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="refutation"
              className="overflow-clip [overflow-clip-margin:4px]"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              <div className="space-y-5 pt-2 pb-2">{children}</div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
