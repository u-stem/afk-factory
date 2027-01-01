import type { LinkOptions } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";
import { Fragment, type ReactNode, useMemo } from "react";

import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { AddWorkItemButton } from "@/client/features/work-items/components/add-work-item-button";
import {
  WorkFilterButton,
  WorkFilterChips,
} from "@/client/features/work-items/components/work-filter-bar";
import { EmptyState } from "@/client/features/work-items/components/work-item-list-empty";
import { WorkSectionList } from "@/client/features/work-items/components/work-section-list";
import { useLitRows } from "@/client/features/work-items/hooks/use-lit-rows";
import {
  useWorkFilter,
  type WorkFilterInput,
} from "@/client/features/work-items/hooks/use-work-filter";
import { useWorkItemOrder } from "@/client/features/work-items/hooks/use-work-item-order";
import { listSectionsOf } from "@/client/features/work-items/lib/list-sections";
import { HEIGHT_PRESENCE } from "@/client/features/work-items/lib/row-presence";
import { hasClockRow } from "@/client/features/work-items/lib/run-labels";
import { NO_MATCH_TEXT } from "@/client/features/work-items/lib/work-filter-text";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useMenuFrame } from "@/client/hooks/use-menu-frame";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { ROW_PRESENCE } from "@/client/lib/motion";
import type { LeftoverIssue } from "@/shared/api-types";
import { unfinishedEmptyText } from "@/shared/empty-text";
import type { SectionFactory } from "@/shared/work-item-sections";

/**
 * タスクの一覧の画面。次に動くのが誰かで区切り、1つの仕事を1行で並べる。
 *
 * 全体の一覧(`/`)と、プロダクトのページ(`/products/$id`)で使う。どちらも同じ形にする。
 * `title` は見出しで、全体の一覧は「タスク」、プロダクトのページはプロダクトの名前である。
 * `toolbar` は上の帯の右で、追加のボタンの左に置くもの(全体の一覧の「同期」、プロダクトのページの「プロダクトの設定」)、`commands` は ⌘K に足す、この画面のコマンドである。
 * `pullArea` は、スマホの幅で、画面の先頭を下へ引いたときに、見出しの上に開くもの(全体の一覧の同期)である。
 * `items` は、終わっていないタスクのすべてを、並び順で、絞らずに渡す。`productId` を渡すと、そのプロダクトの仕事だけを並べる。
 * `recent` は、最近終了したタスク、`leftovers` は、元の Issue が残っているタスクで、どちらも一覧の範囲に絞って渡す。
 * `finishedCount` は、同じ範囲の終わったタスクの数。空のときの文を決めるのに使う。
 * `products` は生きているプロダクトの一覧で、行の印に使う。プロダクトのページでは空にする(すべて同じプロダクトのため)。
 * `matches` は、フィルターに当たる、終わっていないタスクの ID(絞っていなければ undefined)で、`filtering` は、その条件と、選び直したものを受け取って読み直す関数である。
 * `fixLimit` は直しの上限で、直しの段階に添える。`factory` は、自動進行の入切(`sectionFactory`)で、見出しの横の文を決める。どちらも、ファクトリーの状態が読めていなければ undefined。
 */
export function WorkListPage({
  title,
  toolbar,
  pullArea,
  commands,
  history,
  items,
  recent,
  leftovers,
  finishedCount,
  products,
  productId,
  matches,
  filtering,
  fixLimit,
  factory,
  caughtUp = true,
}: {
  title: string;
  toolbar?: ReactNode;
  pullArea?: ReactNode;
  commands?: PageCommandGroup;
  history: LinkOptions;
  items: readonly WorkItemSummary[];
  recent: readonly WorkItemSummary[];
  leftovers: readonly LeftoverIssue[];
  finishedCount: number;
  products: readonly ProductOption[];
  productId: string | undefined;
  matches: readonly string[] | undefined;
  filtering: WorkFilterInput;
  fixLimit: number | undefined;
  factory: SectionFactory | undefined;
  caughtUp?: boolean;
}) {
  const lit = useLitRows(caughtUp);
  const reduceMotion = usePrefersReducedMotion();
  const onPhone = usePhoneWidth();
  const menuFrame = useMenuFrame();
  // 時刻とともに変わるもの(一時停止の解除の時刻、開始日時の待ち)を持つ行があるときだけ、分の境目ごとに描き直す。
  const now = useMinuteClock(items.some(hasClockRow));
  const matched = useMemo(
    () => (matches === undefined ? undefined : new Set(matches)),
    [matches],
  );
  const scope = { productId, matches: matched };
  const order = useWorkItemOrder(items, scope, now);
  const filter = useWorkFilter("open", productId, filtering);
  const sections = listSectionsOf({
    items: order.items,
    recent,
    leftovers,
    scope,
    now,
    fixLimit,
    factory,
  });
  // 絞っているときは、最近終了したものだけが当たることもある。
  const filled =
    matches === undefined
      ? sections.some(({ id }) => id !== "recent")
      : sections.length > 0;
  return (
    <Page
      // プロダクトの一覧は、「メニュー」から開く。全体の一覧は、下の帯から開くので、戻る先がない。
      {...(productId === undefined ? {} : menuFrame)}
      title={title}
      // スマホの幅では、流しても「追加」に指が届くようにする(iOS の上の帯と同じ)。
      pinsHeader={onPhone}
      pullArea={pullArea}
      titleEnd={<WorkFilterButton control={filter} />}
      underTitle={<WorkFilterChips control={filter} />}
      toolbar={
        // 主な操作(塗った追加のボタン)を右端に置き、補う操作をその左に並べる。
        <div className="flex items-center gap-1 max-md:gap-2">
          {toolbar}
          <AddWorkItemButton />
        </div>
      }
      commands={commands}
    >
      {/* 絞り直したら、並びを作り直して一度に替える。替わっただけの行を、入ってきた行と見分けるためである。 */}
      <Fragment key={JSON.stringify(filtering.shown.filter)}>
        {/* 終わっていない仕事がなければ、そのことを言い、最近終了したものは、その下に残す。 */}
        {/* 下の区切りが跳ばないよう、高さごと出入りさせる。文の上の余白も、枠の中に閉じ込めて(flow-root)、一緒に縮める。 */}
        <AnimatePresence initial={false}>
          {!filled && (
            <m.div
              key="empty"
              {...HEIGHT_PRESENCE}
              transition={ROW_PRESENCE}
              className="flow-root overflow-clip"
            >
              <EmptyState
                text={
                  matches === undefined
                    ? unfinishedEmptyText(
                        productId !== undefined,
                        finishedCount,
                      )
                    : NO_MATCH_TEXT
                }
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
            lit,
          }}
          history={history}
          reduceMotion={reduceMotion}
        />
      </Fragment>
    </Page>
  );
}
