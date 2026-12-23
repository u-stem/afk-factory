import { Link } from "@tanstack/react-router";
import { CircleDotIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { StatusLabel } from "@/client/features/work-items/components/kind-status-label";
import {
  productOf,
  rowClassName,
} from "@/client/features/work-items/components/work-item-row";
import {
  LINK_RING_CORNERS,
  RowProduct,
} from "@/client/features/work-items/components/work-item-row-content";
import {
  CountBadge,
  HEADING_CLASS_NAME,
} from "@/client/features/work-items/components/work-item-section";
import { LEFTOVER_SECTION_LABEL } from "@/client/features/work-items/lib/issue-leftover";
import { HEIGHT_PRESENCE } from "@/client/features/work-items/lib/row-presence";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import type { LeftoverIssue } from "@/shared/api-types";
import { formatDate } from "@/shared/date-format";
import { LEFTOVER_STATE_LABELS } from "@/shared/issue-leftover-text";
import { issueReference } from "@/shared/source-label";

// 区切りの1行。欄の並びと幅は、下に続く終わった項目の行(`RowContent`)とそろえる。並ぶ項目はどれも完了なので、結果は「完了」で決まっている。
// 知らせのある「状況」のタブへ移る。
function LeftoverRow({
  item,
  products,
  now,
}: {
  item: LeftoverIssue;
  products: readonly ProductOption[];
  now: number;
}) {
  const noteId = useId();
  const product = productOf(item.productId, products);
  const number = formatWorkItemNumber(item.number);
  return (
    <m.li
      {...HEIGHT_PRESENCE}
      transition={ROW_PRESENCE}
      className={cn("group/row", rowClassName(false), "overflow-hidden")}
    >
      <div className="flex items-center gap-3 px-4 py-3 text-sm">
        <span className="hidden w-19 shrink-0 text-[13px] text-muted-foreground @md:block">
          <StatusLabel status="done" />
        </span>
        <div className="min-w-0 flex-1">
          {/* 同じ項目が、下の一覧にも並ぶことがある。この行から開いた「状況」のタブから戻ったときだけ、この行がフォーカスを受ける。 */}
          <Link
            to="/items/$id/runs"
            params={{ id: item.id }}
            data-arrival-focus={`/items/${item.id}/runs`}
            draggable={false}
            aria-describedby={noteId}
            className={cn(
              "line-clamp-3 font-medium text-pretty outline-none @md:line-clamp-2 after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset",
              LINK_RING_CORNERS,
            )}
          >
            <Phrases text={item.title} />
          </Link>
          <p
            id={noteId}
            className="pt-0.5 text-[13px] text-pretty text-muted-foreground tabular-nums"
          >
            <Phrases
              text={`${issueReference(item.issue)} · ${LEFTOVER_STATE_LABELS[item.issueLeftover.state]}`}
            />
          </p>
          <p className="mt-0.5 flex min-w-0 items-center gap-3 text-[13px] text-muted-foreground @md:hidden">
            <span className="shrink-0 tabular-nums">{number}</span>
            <span className="shrink-0">
              <StatusLabel status="done" />
            </span>
            {product !== undefined && <RowProduct product={product} />}
          </p>
        </div>
        <span className="hidden w-12 shrink-0 text-[13px] text-muted-foreground tabular-nums @md:block">
          {number}
        </span>
        {products.length > 0 && (
          <span className="hidden w-28 shrink-0 text-[13px] text-muted-foreground @md:flex">
            {product !== undefined && <RowProduct product={product} />}
          </span>
        )}
        <time
          dateTime={item.mergedAt}
          className="hidden w-[6.5rem] shrink-0 text-right text-[13px] whitespace-nowrap text-muted-foreground tabular-nums @md:block"
        >
          {formatDate(new Date(item.mergedAt), new Date(now))}
        </time>
      </div>
    </m.li>
  );
}

/**
 * 終了のタブの先頭の区切り「元の Issue の確認」。PR をマージした後も、元の Issue が残っている項目を並べる。
 *
 * 並べる項目の選択には、左右されない。項目がなければ、区切りごと出さない。
 * 開いたときからある区切りと行は動かさず、読み直しで出入りしたものだけを、高さで動かす。
 *
 * @param props `items` は、一覧の範囲に絞った、残っている項目。`products` は、行のプロダクト名を引く一覧で、プロダクトのページでは空。`now` は、日付の年を省くかを決める時刻。
 */
export function LeftoverIssueSection({
  items,
  products,
  now,
}: {
  items: readonly LeftoverIssue[];
  products: readonly ProductOption[];
  now: number;
}) {
  const headingId = useId();
  return (
    <AnimatePresence initial={false}>
      {items.length > 0 && (
        <m.section
          key="leftover-issues"
          aria-labelledby={headingId}
          {...HEIGHT_PRESENCE}
          transition={ROW_PRESENCE}
          className="overflow-clip"
        >
          <div className="pt-9">
            <h2 id={headingId} className={cn(HEADING_CLASS_NAME, "pb-2.5")}>
              <span className="inline-flex items-center gap-1.5">
                <CircleDotIcon aria-hidden="true" className="size-3.5" />
                {LEFTOVER_SECTION_LABEL}
              </span>
              <CountBadge count={items.length} />
            </h2>
            <ol className="overflow-hidden rounded-xl border border-border">
              <AnimatePresence initial={false}>
                {items.map((item) => (
                  <LeftoverRow
                    key={item.id}
                    item={item}
                    products={products}
                    now={now}
                  />
                ))}
              </AnimatePresence>
            </ol>
          </div>
        </m.section>
      )}
    </AnimatePresence>
  );
}
