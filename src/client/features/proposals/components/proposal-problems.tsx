import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, CircleCheckIcon } from "lucide-react";
import { m } from "motion/react";
import { useId, useState } from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { DisclosureBody } from "@/client/components/disclosure";
import { ExternalLink } from "@/client/components/external-link";
import { LIST_BOX } from "@/client/components/list-section";
import { Phrases } from "@/client/components/phrases";
import { RenderGuard } from "@/client/components/render-guard";
import type {
  FixMark,
  ProblemsView,
  ProblemView,
} from "@/client/features/proposals/lib/proposal-problems";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const SMALL_HEADING = "text-sm font-medium text-muted-foreground";

const ITEM_LINK =
  "rounded-sm font-medium text-foreground tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

// 問題を見つけた監査、見直した PR、日を、点で区切って並べる。監査と PR は、移れるリンクである。
function Source({ problem }: { problem: ProblemView }) {
  const { audit, pullRequest, day } = problem;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-note text-muted-foreground tabular-nums">
      <Link
        to="/items/$id"
        params={{ id: audit.id }}
        data-return-focus={`/items/${audit.id}`}
        className={ITEM_LINK}
      >
        {audit.text}
      </Link>
      {pullRequest !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          {pullRequest.url === undefined ? (
            pullRequest.text
          ) : (
            <span className="text-foreground">
              <ExternalLink href={pullRequest.url}>
                {pullRequest.text}
              </ExternalLink>
            </span>
          )}
        </>
      )}
      <span aria-hidden="true">·</span>
      {day}
    </p>
  );
}

// 問題の説明。監査のエージェントが書いた Markdown なので、描けなければ、そのままの文字で出す。
function Explanation({
  problem,
  size,
}: {
  problem: ProblemView;
  size: "body" | "chat";
}) {
  const { key, body } = problem;
  if (body === undefined || body === "") return null;
  return (
    <RenderGuard
      resetKey={key}
      fallback={
        <p className="wrap-anywhere whitespace-pre-wrap text-read/relaxed">
          {body}
        </p>
      }
    >
      <AgentMarkdown source={body} headingBase={4} size={size} />
    </RenderGuard>
  );
}

// ほかの問題の1行。押すと、説明を開く。
function ProblemRow({ problem }: { problem: ProblemView }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const { audit, pullRequest, day } = problem;
  return (
    <li className="group/row border-t border-border first:border-t-0">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className={cn(
            "flex w-full items-start gap-3 px-3.5 py-2.5 text-left outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent",
            "group-first/row:rounded-t-[calc(var(--radius-xl)-1px)]",
            !open && "group-last/row:rounded-b-[calc(var(--radius-xl)-1px)]",
          )}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-row text-pretty wrap-anywhere">
              <Phrases text={problem.title} />
            </span>
            <span className="block text-row-note text-muted-foreground tabular-nums">
              {[audit.text, pullRequest?.text, day]
                .filter((part) => part !== undefined)
                .join(" · ")}
            </span>
          </span>
          <m.span
            aria-hidden="true"
            className="mt-0.5 inline-flex shrink-0 text-muted-foreground"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-4" />
          </m.span>
        </button>
      </h3>
      <DisclosureBody bodyId={bodyId} show={open}>
        <div className="px-3.5 pt-0.5 pb-3.5">
          <Explanation problem={problem} size="chat" />
          <div className="mt-2.5">
            <Source problem={problem} />
          </div>
        </div>
      </DisclosureBody>
    </li>
  );
}

// 問題の並びに挟む、直した印の行。
function FixRow({ fix }: { fix: FixMark }) {
  return (
    <li className="flex items-center gap-1.5 border-t border-border bg-muted/50 px-3.5 py-2 text-note text-muted-foreground tabular-nums first:border-t-0">
      <CircleCheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>
        <Link
          to="/items/$id"
          params={{ id: fix.itemId }}
          data-return-focus={`/items/${fix.itemId}`}
          className={ITEM_LINK}
        >
          {fix.itemText}
        </Link>{" "}
        で修正
      </span>
      <span>{fix.day}</span>
    </li>
  );
}

/**
 * 改善案の詳細の本文。案を挙げた監査が見つけた、起きた問題を並べる。
 *
 * 見出しの下の題は改善案で、ここに並ぶのは問題である。取り違えないよう、それぞれの並びに名前を付ける。
 * いちばん新しい問題は、説明まで開いたまま見せる。ほかの問題は、枠の中の行にし、押すと説明を開く。
 * 直した後にまた挙がった案では、行の間に、直した印を挟む。
 */
export function ProposalProblems({ view }: { view: ProblemsView }) {
  const newestId = useId();
  const othersId = useId();
  const { newest, later, fix, earlier } = view;
  const count = later.length + earlier.length;
  return (
    <>
      {newest !== undefined && (
        <section aria-labelledby={newestId}>
          <h2 id={newestId} className={SMALL_HEADING}>
            起きた問題
          </h2>
          <h3 className="mt-2 text-lg leading-snug font-semibold text-pretty wrap-anywhere">
            <Phrases text={newest.title} />
          </h3>
          <div className="mt-1.5">
            <Source problem={newest} />
          </div>
          <div className="mt-4">
            <Explanation problem={newest} size="body" />
          </div>
        </section>
      )}
      {count > 0 && (
        <section aria-labelledby={othersId} className="mt-10">
          <div className="flex items-baseline gap-2">
            <h2 id={othersId} className={SMALL_HEADING}>
              同じ改善案で防げた、ほかの問題
            </h2>
            <span className="text-sm text-muted-foreground tabular-nums">
              {count}
              <span className="sr-only">件</span>
            </span>
          </div>
          <ol className={cn(LIST_BOX, "mt-3 overflow-clip")}>
            {later.map((problem) => (
              <ProblemRow key={problem.key} problem={problem} />
            ))}
            {fix !== undefined && <FixRow fix={fix} />}
            {earlier.map((problem) => (
              <ProblemRow key={problem.key} problem={problem} />
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
