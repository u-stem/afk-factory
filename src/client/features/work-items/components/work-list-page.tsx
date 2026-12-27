import type { LinkOptions } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { AddWorkItemButton } from "@/client/features/work-items/components/add-work-item-button";
import { EmptyState } from "@/client/features/work-items/components/work-item-list-empty";
import { WorkSectionList } from "@/client/features/work-items/components/work-section-list";
import { useHasBeenEmpty } from "@/client/features/work-items/hooks/use-has-been-empty";
import { useWorkItemOrder } from "@/client/features/work-items/hooks/use-work-item-order";
import { listSectionsOf } from "@/client/features/work-items/lib/list-sections";
import { HEIGHT_PRESENCE } from "@/client/features/work-items/lib/row-presence";
import { hasClockRow } from "@/client/features/work-items/lib/run-labels";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { ROW_PRESENCE } from "@/client/lib/motion";
import type { LeftoverIssue } from "@/shared/api-types";
import { unfinishedEmptyText } from "@/shared/empty-text";
import type { SectionFactory } from "@/shared/work-item-sections";

/**
 * 作業項目の一覧の画面。次に動くのが誰かで区切り、1つの仕事を1行で並べる。
 *
 * 全体の一覧(`/`)と、プロダクトのページ(`/products/$id`)で使う。どちらも同じ形にする。
 * `title` は見出しで、全体の一覧は「作業項目」、プロダクトのページはプロダクトの名前である。
 * `toolbar` は上の帯の右で、追加のボタンの左に置くもの(全体の一覧の「同期」、プロダクトのページの「プロダクトの設定」)、`commands` は ⌘K に足す、この画面のコマンドである。
 * `items` は、終わっていない項目のすべてを、並び順で、絞らずに渡す。`productId` を渡すと、そのプロダクトの仕事だけを並べる。
 * `recent` は、最近終了した項目、`leftovers` は、元の Issue が残っている項目で、どちらも一覧の範囲に絞って渡す。
 * `finishedCount` は、同じ範囲の終わった項目の数。空のときの文を決めるのに使う。
 * `products` は生きているプロダクトの一覧で、行の印に使う。プロダクトのページでは空にする(すべて同じプロダクトのため)。
 * `fixLimit` は直しの上限で、直しの段階に添える。`factory` は、自動進行の入切(`sectionFactory`)で、見出しの横の文を決める。どちらも、ファクトリーの状態が読めていなければ undefined。
 */
export function WorkListPage({
  title,
  toolbar,
  commands,
  history,
  items,
  recent,
  leftovers,
  finishedCount,
  products,
  productId,
  fixLimit,
  factory,
}: {
  title: string;
  toolbar?: ReactNode;
  commands?: PageCommandGroup;
  history: LinkOptions;
  items: readonly WorkItemSummary[];
  recent: readonly WorkItemSummary[];
  leftovers: readonly LeftoverIssue[];
  finishedCount: number;
  products: readonly ProductOption[];
  productId: string | undefined;
  fixLimit: number | undefined;
  factory: SectionFactory | undefined;
}) {
  const reduceMotion = usePrefersReducedMotion();
  // 時刻とともに変わるもの(一時停止の解除の時刻、開始日時の待ち)を持つ行があるときだけ、分の境目ごとに描き直す。
  const now = useMinuteClock(items.some(hasClockRow));
  const order = useWorkItemOrder(items, productId, now);
  const sections = listSectionsOf({
    items: order.items,
    recent,
    leftovers,
    productId,
    now,
    fixLimit,
    factory,
  });
  const open = sections.some(({ id }) => id !== "recent");
  const hasBeenEmpty = useHasBeenEmpty(open ? 1 : 0);
  return (
    <Page
      wide
      title={title}
      toolbar={
        // 主な操作(塗った追加のボタン)を右端に置き、補う操作をその左に並べる。
        <div className="flex items-center gap-1 max-sm:gap-0.5">
          {toolbar}
          <AddWorkItemButton />
        </div>
      }
      commands={commands}
    >
      {/* 終わっていない仕事がなければ、そのことを言い、最近終了したものは、その下に残す。 */}
      {/* 下の区切りが跳ばないよう、高さごと出入りさせる。 */}
      <AnimatePresence initial={false}>
        {!open && (
          <m.div
            key="empty"
            {...HEIGHT_PRESENCE}
            transition={ROW_PRESENCE}
            className="overflow-clip"
          >
            <EmptyState
              text={unfinishedEmptyText(productId !== undefined, finishedCount)}
            />
          </m.div>
        )}
      </AnimatePresence>
      <WorkSectionList
        sections={sections}
        order={order}
        shared={{
          products,
          // 1つしかなければ、どの行も同じ印になる。
          showMark: products.length >= 2,
          // つかんだ行は、置いて収まり、影が消えるまで raisedIds に残る。
          reordering: order.raisedIds.size > 0,
        }}
        history={history}
        animateFirstRows={hasBeenEmpty}
        reduceMotion={reduceMotion}
      />
    </Page>
  );
}
