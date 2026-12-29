import { Link } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";
import { useId } from "react";

import { DisclosureBody } from "@/client/components/disclosure";
import { LIST_BOX, ListSectionHeading } from "@/client/components/list-section";
import { Phrases } from "@/client/components/phrases";
import { ProductMark } from "@/client/components/product-mark";
import { SECTION_ICONS } from "@/client/features/proposals/components/section-icons";
import {
  PROPOSAL_SECTION_LABELS,
  type ProposalRowView,
  type ProposalSectionView,
} from "@/client/features/proposals/lib/proposal-sections";
import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 行の左に出すもの。案では回数、不具合ではプロダクトの印である。どちらも、同じ幅に収める。
function RowLead({
  lead,
  quiet,
}: {
  lead: ProposalRowView["lead"];
  quiet: boolean;
}) {
  if ("count" in lead) {
    return (
      <span className="w-9 shrink-0 text-right whitespace-nowrap text-muted-foreground tabular-nums">
        <span className={cn("font-semibold", !quiet && "text-foreground")}>
          {lead.count}
        </span>{" "}
        回
      </span>
    );
  }
  return (
    <span className="flex w-9 shrink-0 justify-end self-center">
      {lead.product !== null && (
        <>
          <ProductMark name={lead.product} place="list" />
          <span className="sr-only">{lead.product}</span>
        </>
      )}
    </span>
  );
}

// 案か不具合1つの行。どこを押しても、詳細を開く。
// 狭い幅では、右に添える文字を、題の下の行へ移す。
function ProposalRow({
  row,
  quiet,
  arrival,
}: {
  row: ProposalRowView;
  quiet: boolean;
  arrival: readonly string[];
}) {
  return (
    // 区切り線は疑似要素で引く。border だと、高さ 0 まで縮んでも線の分だけ残るため。
    <m.li
      className="group/row relative overflow-clip before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-border first:before:hidden"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <Link
        to={
          row.kind === "defect"
            ? "/proposals/defects/$number"
            : "/proposals/$number"
        }
        params={{ number: String(row.number) }}
        data-proposal-link={row.path}
        data-arrival-focus={arrival.join(" ")}
        className={cn(
          "flex flex-wrap items-baseline gap-x-3 px-3.5 py-2.5 text-row outline-none @xl:pr-4 @xl:pl-5",
          "hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent",
          // 箱の角の丸みに、フォーカスの輪を切られないよう、端の行の角を、枠の内側に合わせて丸める。
          "group-first/row:rounded-t-[calc(var(--radius-xl)-1px)] group-last/row:rounded-b-[calc(var(--radius-xl)-1px)]",
        )}
      >
        <RowLead lead={row.lead} quiet={quiet} />
        <span
          className={cn(
            "min-w-0 flex-1 text-pretty",
            quiet && "text-muted-foreground",
          )}
        >
          <Phrases text={row.title} />
        </span>
        {row.note !== undefined && (
          <span className="text-row-note text-muted-foreground tabular-nums @max-xl:basis-full @max-xl:pl-12">
            {row.note}
          </span>
        )}
      </Link>
    </m.li>
  );
}

/**
 * 提案の一覧の区切り1つ。見出しと、案と不具合の行からなる。
 *
 * 見出しと箱の形は、タスクの一覧と同じである。畳む区切りは、見出しだけを出し、押すと行を開く。
 * 後から入った行と出ていく行は、高さを動かす。画面を開いたときからある行は動かさない。
 *
 * @param props.open 行が見えているか。
 * @param props.onToggle 畳む区切りの見出しを押したときに呼ぶ。
 * @param props.arrivals 行ごとの、どの詳細から戻ったときに、フォーカスを受けるか。
 */
export function ProposalSection({
  section,
  open,
  onToggle,
  arrivals,
}: {
  section: ProposalSectionView;
  open: boolean;
  onToggle: () => void;
  arrivals: ReadonlyMap<string, readonly string[]>;
}) {
  const headingId = useId();
  const bodyId = useId();
  const rows = (
    <ul className={cn(LIST_BOX, "overflow-clip")}>
      <AnimatePresence initial={false}>
        {section.rows.map((row) => (
          <ProposalRow
            key={row.path}
            row={row}
            quiet={section.id === "linked" || section.id === "dismissed"}
            arrival={arrivals.get(row.path) ?? [row.path]}
          />
        ))}
      </AnimatePresence>
    </ul>
  );
  return (
    <section aria-labelledby={headingId} className="pt-7">
      <ListSectionHeading
        id={headingId}
        icon={SECTION_ICONS[section.id]}
        label={PROPOSAL_SECTION_LABELS[section.id]}
        count={section.rows.length}
        fold={section.folds ? { open, bodyId, onToggle } : undefined}
      />
      {section.folds ? (
        <DisclosureBody bodyId={bodyId} show={open}>
          {rows}
        </DisclosureBody>
      ) : (
        rows
      )}
    </section>
  );
}
