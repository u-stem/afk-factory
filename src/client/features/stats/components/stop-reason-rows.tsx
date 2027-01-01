import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { m } from "motion/react";

import { DisclosureBody } from "@/client/components/disclosure";
import { WrappedText } from "@/client/components/wrapped-text";
import {
  BAR_PLACE,
  BOX,
  rowClass,
} from "@/client/features/stats/components/boxed-section";
import { ShareBarTrack } from "@/client/features/stats/components/share-bar";
import { useOpenReasons } from "@/client/features/stats/hooks/use-open-reasons";
import type { StopReasonRow } from "@/client/features/stats/lib/failure-breakdown";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 理由で止まったタスクの並び。行の全体が、そのタスクの実行のタブへのリンクである。
// 戻ったときは、押した行だけがフォーカスを受ける(data-return-focus、use-focus-on-navigation.ts)。
function StoppedItems({
  row: { id: rowId, items, restText },
  leaveBy,
  returnsTo,
}: { row: StopReasonRow } & Pick<
  ReturnType<typeof useOpenReasons>,
  "leaveBy" | "returnsTo"
>) {
  return (
    <ul role="list" className="px-2 pb-2">
      {items.map(({ id, title, note }) => (
        <li key={id}>
          <Link
            to="/items/$id/runs"
            params={{ id }}
            data-return-focus={
              returnsTo(rowId, id) ? `/items/${id}` : undefined
            }
            onClick={() => leaveBy(rowId, id)}
            className="block rounded-md px-2 py-1.5 transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
          >
            <span className="block text-pretty wrap-anywhere">{title}</span>
            <span className="block text-note text-muted-foreground tabular-nums">
              {note}
            </span>
          </Link>
        </li>
      ))}
      {restText !== undefined && (
        <li className="px-2 py-1.5 text-note text-muted-foreground tabular-nums">
          {restText}
        </li>
      )}
    </ul>
  );
}

function ReasonFacts({ row }: { row: StopReasonRow }) {
  return (
    <>
      <span className="min-w-0 flex-1 text-pretty text-muted-foreground">
        <WrappedText text={row.label} />
      </span>
      <span className="shrink-0 font-medium tabular-nums">{row.value}</span>
      <ShareBarTrack bar={row.bar} tone="accent" className={BAR_PLACE} />
    </>
  );
}

/**
 * 止まった理由の行の箱。行を押すと、その理由で止まったタスクを、行の下に開く。
 *
 * 開けるタスクのない行(ごみ箱のタスクだけが止まった理由)は、押せない行にする。
 * 行の形は、ほかの箱の行(`BoxedRows`)と同じで、右端に、開閉の矢印が付く。
 */
export function StopReasonRows({ rows }: { rows: readonly StopReasonRow[] }) {
  const { isOpen, toggleOf, bodyIdOf, leaveBy, returnsTo } = useOpenReasons();
  return (
    // 印を消した一覧は、WebKit で一覧の意味を失う。role で戻す。中のタスクの並びも同じ。
    <ul role="list" className={BOX}>
      {rows.map((row) => {
        const open = isOpen(row.id);
        return row.items.length === 0 ? (
          <li key={row.id} className={cn(rowClass(true), "gap-3")}>
            <ReasonFacts row={row} />
            <span className="size-4 shrink-0" />
          </li>
        ) : (
          <li key={row.id} className="group/reason">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyIdOf(row.id)}
              onClick={toggleOf(row.id)}
              className={cn(
                rowClass(true),
                "w-full gap-3 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent",
                // 箱の角の丸みに、地とフォーカスの輪がはみ出さないよう、端の行の角を、枠の内側に合わせて丸める。
                "group-first/reason:rounded-t-[calc(var(--radius-xl)-1px)]",
                !open &&
                  "group-last/reason:rounded-b-[calc(var(--radius-xl)-1px)]",
              )}
            >
              <ReasonFacts row={row} />
              {/* 開くと下を向く。 */}
              <m.span
                aria-hidden="true"
                className="inline-flex h-5 shrink-0 items-center self-start text-muted-foreground"
                initial={false}
                animate={{ rotate: open ? 90 : 0 }}
                transition={SIDEBAR_LABEL_TRANSITION}
              >
                <ChevronRightIcon className="size-4" />
              </m.span>
            </button>
            <DisclosureBody bodyId={bodyIdOf(row.id)} show={open}>
              <StoppedItems row={row} leaveBy={leaveBy} returnsTo={returnsTo} />
            </DisclosureBody>
          </li>
        );
      })}
    </ul>
  );
}
