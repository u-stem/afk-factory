import type { LinkOptions } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Page } from "@/client/components/page";
import type { PageCommandGroup } from "@/client/components/page-commands";
import { PageTabs } from "@/client/components/page-tabs";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { AddWorkItemButton } from "@/client/features/work-items/components/add-work-item-button";
import { DoneFilterSelect } from "@/client/features/work-items/components/done-filter-select";
import { LeftoverIssueSection } from "@/client/features/work-items/components/leftover-issue-section";
import {
  EmptyState,
  ListOrEmpty,
} from "@/client/features/work-items/components/work-item-list-empty";
import {
  PlainList,
  type RowShared,
} from "@/client/features/work-items/components/work-item-row";
import { SectionList } from "@/client/features/work-items/components/work-item-section-list";
import { useDoneShowMore } from "@/client/features/work-items/hooks/use-done-show-more";
import { useHasBeenEmpty } from "@/client/features/work-items/hooks/use-has-been-empty";
import { useWorkItemOrder } from "@/client/features/work-items/hooks/use-work-item-order";
import { LEFTOVER_TAB_MARK_TEXT } from "@/client/features/work-items/lib/issue-leftover";
import { hasClockRow } from "@/client/features/work-items/lib/run-labels";
import {
  doneTabEmptyText,
  tabEmptyText,
} from "@/client/features/work-items/lib/tab-empty-text";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import {
  DONE_CAPPED_TEXT,
  doneListEnd,
  type DoneView,
} from "@/client/features/work-items/lib/work-item-views";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  LIST_TAB_LABELS,
  LIST_TABS,
  type ListTab,
  type SectionTab,
  tabCountOf,
  type TabCounts,
  tabOfItem,
} from "@/client/lib/list-tabs";
import type { LeftoverIssue } from "@/shared/api-types";
import { rowNoteOf } from "@/shared/run-labels";
import type { SectionFactory } from "@/shared/work-item-sections";

/**
 * 作業項目の一覧の画面の枠。見出し、追加のボタン、要対応、自動、保留、終了のタブを持ち、タブの本文を `children` に描く。
 *
 * 全体の一覧(`/attention` など)と、プロダクトのページ(`/products/$id/attention` など)で使う。どちらも同じ形にする。
 * 4つのタブをまたいで残るよう、タブの親のルートが描く。タブの下線が、作り直されずに滑って移るようにするため。
 * `title` は見出しで、全体の一覧は「作業項目」、プロダクトのページはプロダクトの名前である。
 * `toolbar` は上の帯の右で、追加のボタンの左に置くもの(全体の一覧の「同期」、プロダクトのページの「プロダクトの設定」)、`commands` は ⌘K に足す、この画面のコマンドである。
 * `tab` は開いているタブ、`links` はタブごとの行き先(`linkOptions` で作る)である。
 * `counts` は、タブの名前に添える数の元になる、区切るタブごとの項目の数である。
 * `hasLeftoverIssues` は、元の Issue が残っている項目が、この一覧の範囲にあるか。あれば、終了のタブに点を付ける。
 * `children` は、開いているタブの本文(`OpenWorkItems` か `DoneWorkItems`)である。
 */
export function WorkItemsPage({
  title,
  toolbar,
  commands,
  tab,
  counts,
  hasLeftoverIssues,
  links,
  children,
}: {
  title: string;
  toolbar?: ReactNode;
  commands?: PageCommandGroup;
  tab: ListTab;
  counts: TabCounts;
  hasLeftoverIssues: boolean;
  links: Readonly<Record<ListTab, LinkOptions>>;
  children: ReactNode;
}) {
  return (
    <Page
      title={title}
      toolbar={
        // 主な操作(塗った追加のボタン)を右端に置き、補う操作をその左に並べる。
        <div className="flex items-center gap-1 max-sm:gap-0.5">
          {toolbar}
          <AddWorkItemButton />
        </div>
      }
      commands={commands}
      tabs={
        <PageTabs
          label="表示"
          tabs={LIST_TABS.map((listTab) => ({
            label: LIST_TAB_LABELS[listTab],
            link: links[listTab],
            count: tabCountOf(listTab, counts),
            mark:
              listTab === "done" && hasLeftoverIssues
                ? LEFTOVER_TAB_MARK_TEXT
                : undefined,
          }))}
          current={LIST_TABS.indexOf(tab)}
        />
      }
    >
      {children}
    </Page>
  );
}

/**
 * 要対応、自動、保留のタブ。そのタブの状態の項目を、状態の区切りに分けて並べる。
 *
 * `tab` は開いているタブ。
 * `items` は並び順の一覧で、絞らずに全件を渡す(絞るのは `useWorkItemOrder`)。
 * `products` は生きているプロダクトの一覧で、行のプロダクト名を引くのに使う。プロダクトのページでは空にし、行にプロダクト名を出さない(すべて同じプロダクトのため)。
 * `productId` を渡すと、そのプロダクトの項目だけを並べる。
 * `firstRun` は、作業項目がまだ1件もないか(`isFirstRun`)。空のタブの文を決めるのに使う。
 * `fixLimit` は直しの上限で、進行中の行の段階に添える。ファクトリーの状態が読めていなければ undefined。
 * `factory` は、自動進行の入切(`sectionFactory`)で、自動進行が切れていることを伝える文と、着手待ちの項目が並ぶ区切りを決める。ファクトリーの状態が読めていなければ undefined。
 */
export function OpenWorkItems({
  tab,
  items,
  products,
  productId,
  firstRun,
  fixLimit,
  factory,
}: {
  tab: SectionTab;
  items: readonly WorkItemSummary[];
  products: readonly ProductOption[];
  productId: string | undefined;
  firstRun: boolean;
  fixLimit: number | undefined;
  factory: SectionFactory | undefined;
}) {
  const reduceMotion = usePrefersReducedMotion();
  // 時刻とともに変わるもの(進行中の経った時間、一時停止の解除の時刻、開始日時の待ち)を持つ行があるときだけ、分の境目ごとに描き直す。
  const now = useMinuteClock(
    items.some((item) => tabOfItem(item) === tab && hasClockRow(item)),
  );
  const order = useWorkItemOrder(items, productId, now, factory?.autoRun);
  // 空かどうかは、このタブに並べる件数で決める。
  const shownCount = order.items.filter(
    (item) => tabOfItem(item) === tab,
  ).length;
  const hasBeenEmpty = useHasBeenEmpty(shownCount);
  return (
    <ListOrEmpty
      empty={shownCount === 0}
      emptyState={
        <EmptyState
          text={tabEmptyText(tab, productId !== undefined, firstRun)}
        />
      }
      list={
        <SectionList
          tab={tab}
          order={order}
          now={now}
          products={products}
          fixLimit={fixLimit}
          factory={factory}
          animateFirstRows={hasBeenEmpty}
          reduceMotion={reduceMotion}
        />
      }
    />
  );
}

/**
 * 終了のタブ。終わった(完了か中止の)項目を、区切らずに、終わった新しい順に並べる。
 * 元の Issue が残っている項目があれば、その上に、区切り「元の Issue の確認」を置く。
 *
 * 行の左には結果を、右端には終わった日を出す。タイトルの下には何も付け足さないので、行は1行になる。順位の欄は置かず、並べ替えもしない。
 * `items` は、サーバーが終わった新しい順に返したまま渡す。
 * `leftovers` は、元の Issue が残っている項目で、一覧の範囲に絞って渡す。`view` では絞らない。
 * `products` は生きているプロダクトの一覧で、行のプロダクト名を引くのに使う。プロダクトのページでは空にする。
 * `inProduct` は、プロダクトのページか。空の表示の文を決めるのに使う。
 * `firstRun` は、作業項目がまだ1件もないか(`isFirstRun`)。空の表示の文を決めるのに使う。
 * `finishedCount` は、同じ範囲の終わった項目の数(レビューと監査も数える)。0 なら、切り替えても何も出ないので、選択欄を置かない。
 * `view` は、`items` に並べたもの(`DONE_VIEWS`)。`onViewChange` は、選び直したものを受け取って読み直す関数。
 * `limit` は読んだ件数で、`hasMore` は、その後に続きがあるか。続きがあれば、一覧の下に「さらに表示」を置く。
 * `onShowMore` は、読む件数を受け取って読み直す関数。件数は URL に置き(読み直しと「戻る」で同じ件数を読むため)、読み終えると `limit` に届く。
 */
export function DoneWorkItems({
  items,
  leftovers,
  products,
  inProduct,
  firstRun,
  finishedCount,
  view,
  onViewChange,
  limit,
  hasMore,
  onShowMore,
}: {
  items: readonly WorkItemSummary[];
  leftovers: readonly LeftoverIssue[];
  products: readonly ProductOption[];
  inProduct: boolean;
  firstRun: boolean;
  finishedCount: number;
  view: DoneView;
  onViewChange: (next: DoneView) => void;
  limit: number;
  hasMore: boolean;
  onShowMore: (limit: number) => void;
}) {
  const hasBeenEmpty = useHasBeenEmpty(items.length);
  const { showMore, forget } = useDoneShowMore(items, limit, onShowMore);
  const end = doneListEnd(hasMore, limit);
  // 経った時間を出す行はないので、時計は動かさない。
  // 日付の年を省くかどうかは、表示を描いた時刻で決める。
  const now = useMinuteClock(false);
  // 終了のタブの行には、状態の文は付かない。付くのは、マージの後に問題が起きて、確認済みにしていない項目の文だけである(`rowNoteOf`)。
  const notes = new Map(
    items.flatMap((item) => {
      const note = rowNoteOf(item, undefined, now);
      return note === undefined ? [] : [[item.id, note] as const];
    }),
  );
  const shared: RowShared = {
    products,
    showProductColumn: products.length > 0,
    notes,
    now,
    reordering: false,
  };
  return (
    // 並べる項目の選択欄は、すぐ上のタブの行の右端に重ねる。本文に行を足すと、一覧と空の表示の位置が、ほかのタブとずれるため。
    // `flow-root` で、中の上の余白(`mt-9`)が枠の外へ抜けて、選択欄が下がるのを防ぐ。
    <div className="relative flow-root">
      {finishedCount > 0 && (
        <DoneFilterSelect
          shown={view}
          onChange={(next) => {
            forget();
            onViewChange(next);
          }}
        />
      )}
      <LeftoverIssueSection items={leftovers} products={products} now={now} />
      <ListOrEmpty
        empty={items.length === 0}
        emptyState={
          <EmptyState
            text={doneTabEmptyText({
              inProduct,
              firstRun,
              finishedCount,
              view,
            })}
          />
        }
        list={
          // 見出しの代わりに、タブの並びとの間を区切りの上の余白(SectionFrame)とそろえる。
          <div className="pt-9">
            {/* 最初からある行は動かさず、読み直しと「さらに表示」で後から入った行だけを伸ばす。 */}
            <PlainList
              items={items}
              shared={shared}
              animateFirstRows={hasBeenEmpty}
              growIn
            />
            {/* 読んでいる間も、前の一覧とボタンを出したまま待つ(待ちの表示は出さない)。 */}
            {end === "more" && (
              <div className="mt-4 flex justify-center">
                <Button variant="ghost" onClick={showMore}>
                  さらに表示
                </Button>
              </div>
            )}
            {/* 上限まで読んだら、続きがあることを隠さず、文で伝える。ボタンと同じ位置に置く。 */}
            {end === "capped" && (
              <p className="mt-4 text-center text-sm text-pretty text-muted-foreground">
                <Phrases text={DONE_CAPPED_TEXT} />
              </p>
            )}
          </div>
        }
      />
    </div>
  );
}
