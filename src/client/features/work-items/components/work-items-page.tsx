import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useId } from "react";
import { Page } from "@/client/components/page";
import { Button } from "@/client/components/ui/button";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import {
  KIND_LABELS,
  STATUS_LABELS,
} from "@/client/features/work-items/hooks/work-item-labels";

const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });

function WorkItemRow({ item, rank }: { item: WorkItemSummary; rank: number }) {
  return (
    // タイトルのリンクの当たり判定(::after)を、行全体に広げる。
    // 行全体をリンクにすると、読み上げで行の中身がすべて連結されるため。
    <li className="relative flex items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-accent/60">
      {/* 順位は、リストの位置として読み上げられるので、目で見る分だけにする。 */}
      <span
        aria-hidden="true"
        className="w-5 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums"
      >
        {rank}
      </span>
      {/* 広い幅では種類と条件の件数をタイトルの両脇に、狭い幅ではタイトルの下に出す。 */}
      {/* 出さない側は display: none なので、読み上げには片方だけが届く。 */}
      <span className="hidden w-10 shrink-0 text-[13px] text-muted-foreground @md:block">
        {KIND_LABELS[item.kind]}
      </span>
      <div className="min-w-0 flex-1">
        <Link
          to="/items/$id"
          params={{ id: item.id }}
          className="line-clamp-2 font-medium text-pretty outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
        >
          {item.title}
        </Link>
        <p className="mt-0.5 text-[13px] text-muted-foreground tabular-nums @md:hidden">
          {KIND_LABELS[item.kind]}
          <span aria-hidden="true"> · </span>
          条件 {item.acceptanceCriterionCount}件
        </p>
      </div>
      <span className="hidden shrink-0 text-[13px] text-muted-foreground tabular-nums @md:block">
        条件 {item.acceptanceCriterionCount}件
      </span>
      <time
        dateTime={item.createdAt}
        className="hidden w-[5.5rem] shrink-0 text-right text-[13px] text-muted-foreground tabular-nums @md:block"
      >
        {dateFormat.format(new Date(item.createdAt))}
      </time>
    </li>
  );
}

function TodoSection({ items }: { items: readonly WorkItemSummary[] }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="mt-9">
      <h2
        id={headingId}
        className="mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-muted-foreground"
      >
        {STATUS_LABELS.todo}
        <span className="rounded-full bg-muted px-2 py-px text-xs font-medium tabular-nums">
          {items.length}
          <span className="sr-only">件</span>
        </span>
      </h2>
      <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {items.map((item, index) => (
          <WorkItemRow key={item.id} item={item} rank={index + 1} />
        ))}
      </ol>
    </section>
  );
}

function EmptyState() {
  return (
    <div className="mt-9 rounded-xl border border-dashed border-border px-6 py-14 text-center">
      <p className="font-medium">作業項目はまだありません。</p>
      <p className="mt-1.5 text-sm text-muted-foreground">
        右上の「項目を追加」から、やってほしいことを積めます。
      </p>
    </div>
  );
}

/**
 * 作業項目の一覧の画面(`/`)。
 *
 * 区切りは「人の出番の順」に上から並べる。今あるのは「待機中」だけで、項目がない区切りは出さない。
 *
 * @param items 並び順の一覧。
 */
export function WorkItemsPage({
  items,
}: {
  items: readonly WorkItemSummary[];
}) {
  const { setOpen } = useAddWorkItemDialog();

  return (
    <Page
      title="作業項目"
      description="待機中の項目は、上にあるものから順に進みます。"
      actions={
        <Button onClick={() => setOpen(true)}>
          <PlusIcon />
          項目を追加
        </Button>
      }
    >
      {items.length === 0 ? <EmptyState /> : <TodoSection items={items} />}
    </Page>
  );
}
