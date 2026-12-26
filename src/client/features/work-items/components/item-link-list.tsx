import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";
import { STATUS_LABELS } from "@/shared/work-item-labels";

/** 並べる項目。 */
type LinkedItem = {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly status: WorkItemStatus;
};

const ROW =
  "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none";

// 1行の中身。状態の印、題、添える文字、番号の順に並べる。状態の文字は、印の読み上げの名前にする。
function RowContent({
  item,
  note,
}: {
  item: LinkedItem;
  note: string | undefined;
}) {
  return (
    <>
      <span className="inline-flex h-5 shrink-0 items-center">
        <StatusIcon
          status={item.status}
          className="size-3.5 text-muted-foreground"
        />
        <span className="sr-only">{STATUS_LABELS[item.status]}</span>
      </span>
      <span className="min-w-0 flex-1 text-sm/5">
        <span className="wrap-anywhere">{item.title}</span>
        {note !== undefined && (
          <span className="text-xs/5 text-muted-foreground">
            {" "}
            <Phrases text={note} />
          </span>
        )}
      </span>
      <span className="shrink-0 text-sm/5 text-muted-foreground tabular-nums">
        {formatWorkItemNumber(item.number)}
      </span>
    </>
  );
}

/**
 * 項目を指す1行。行の全体が、その項目の説明のタブへのリンクである。
 *
 * 戻ったときは、その行がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。
 *
 * @param props `item` は指す項目。`note` は題の後ろに淡く添える文字。`linked` を false にすると、リンクにしない(詳細を開けない、ごみ箱の項目)。
 */
export function ItemLinkRow({
  item,
  note,
  linked = true,
}: {
  item: LinkedItem;
  note?: string | undefined;
  linked?: boolean;
}) {
  return linked ? (
    <Link
      to="/items/$id"
      params={{ id: item.id }}
      data-arrival-focus={`/items/${item.id}`}
      className={`${ROW} transition-[background-color] hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent`}
    >
      <RowContent item={item} note={note} />
    </Link>
  ) : (
    <div className={ROW}>
      <RowContent item={item} note={note} />
    </div>
  );
}

/**
 * 説明のタブの、説明の下に置く、つながる項目のまとまり。見出しと、項目の行の並びを持つ。
 *
 * サブ項目、原因の項目、見つかった不具合が使う。右の欄には並べない。件数に上限がなく、題が長いと、欄が長くなりすぎるため。
 *
 * @param props `label` は見出し。`aside` は見出しの横に淡く添える文字。`children` は `li` の並び。
 */
export function ItemLinkSection({
  label,
  aside,
  children,
}: {
  label: string;
  aside?: string | undefined;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mt-9">
      <div className="flex items-baseline gap-2">
        <h2 id={headingId} className="text-sm font-medium">
          {label}
        </h2>
        {aside !== undefined && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {aside}
          </span>
        )}
      </div>
      <ol className="-mx-2 mt-2 flex flex-col">{children}</ol>
    </section>
  );
}
