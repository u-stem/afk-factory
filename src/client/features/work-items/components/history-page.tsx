import { useEffect, useRef } from "react";

import { Page } from "@/client/components/page";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import {
  WorkFilterButton,
  WorkFilterChips,
} from "@/client/features/work-items/components/work-filter-bar";
import {
  EmptyState,
  ListOrEmpty,
} from "@/client/features/work-items/components/work-item-list-empty";
import { PlainList } from "@/client/features/work-items/components/work-row";
import { useDoneShowMore } from "@/client/features/work-items/hooks/use-done-show-more";
import { useHasBeenEmpty } from "@/client/features/work-items/hooks/use-has-been-empty";
import {
  useWorkFilter,
  type WorkFilterInput,
} from "@/client/features/work-items/hooks/use-work-filter";
import { historyEmptyText } from "@/client/features/work-items/lib/history-empty-text";
import {
  finishedRowView,
  type RowView,
} from "@/client/features/work-items/lib/row-view";
import { hasClockRow } from "@/client/features/work-items/lib/run-labels";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import {
  DONE_CAPPED_TEXT,
  type DoneListEnd,
  doneListEnd,
} from "@/client/features/work-items/lib/work-item-views";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import type { ScreenLink } from "@/client/lib/back-target";

/**
 * 履歴の画面。終わった(完了か中止の)仕事を、最後に終わった新しい順に並べる。サブタスクは、親の行の中に入れる。
 *
 * `back` は、直前の画面がわからないときに「戻る」で移る、一覧の行き先と名前である。
 * `works` は、サーバーが新しい順に返したまま渡す。`openItems` は、終わっていないタスクで、まだ終わっていない親を開いたときの、サブタスクの状態に使う。
 * `products` は生きているプロダクトの一覧で、行の印に使う。プロダクトのページでは空にする。
 * `productId` は、プロダクトのページなら、そのプロダクトの ID。`finishedCount` は、同じ範囲の終わったタスクの数(レビューと監査も数える)。どちらも、空の表示の文を決めるのに使う。
 * `filtering` は、`works` を絞った条件と、選び直したものを受け取って読み直す関数。
 * `limit` は読んだ件数で、`hasMore` は、その後に続きがあるか。続きがあれば、一覧の下に「さらに表示」を置く。
 * `onShowMore` は、読む件数を受け取って読み直す関数。件数は URL に置き(読み直しと「戻る」で同じ件数を読むため)、読み終えると `limit` に届く。
 */
export function HistoryPage({
  title,
  back,
  works,
  openItems,
  products,
  productId,
  finishedCount,
  fixLimit,
  filtering,
  limit,
  hasMore,
  onShowMore,
}: {
  title: string;
  back: ScreenLink;
  works: readonly WorkItemSummary[];
  openItems: readonly WorkItemSummary[];
  products: readonly ProductOption[];
  productId: string | undefined;
  finishedCount: number;
  fixLimit: number | undefined;
  filtering: WorkFilterInput;
  limit: number;
  hasMore: boolean;
  onShowMore: (limit: number) => void;
}) {
  const { showMore, forget } = useDoneShowMore(works, limit, onShowMore);
  const { shown, onChange } = filtering;
  const filter = useWorkFilter("history", productId, {
    ...filtering,
    onChange: (next) => {
      forget();
      onChange(next);
    },
  });
  const context = {
    items: new Map(openItems.map((item) => [item.id, item])),
    now: useMinuteClock(openItems.some(hasClockRow)),
    fixLimit,
  };
  const end = doneListEnd(hasMore, limit);
  return (
    <Page
      back={back}
      title={title}
      // スマホの幅では、一覧と同じく、上の帯を留める。
      pinsHeader={usePhoneWidth()}
      // 終わったタスクが1件もなければ、絞っても何も出ない。
      titleEnd={finishedCount > 0 && <WorkFilterButton control={filter} />}
      underTitle={finishedCount > 0 && <WorkFilterChips control={filter} />}
    >
      {/* 選び直したら、並びを作り直して一度に替える。替わっただけの行を、終わったばかりの行と見分けるためである。 */}
      <HistoryList
        key={JSON.stringify(shown.filter)}
        views={works.map((work) => finishedRowView(work, context))}
        products={products}
        emptyText={historyEmptyText({
          inProduct: productId !== undefined,
          finishedCount,
          filter: shown.filter,
        })}
        limit={limit}
        end={end}
        onShowMore={showMore}
      />
    </Page>
  );
}

// 履歴の並びと、その下に置くもの。
function HistoryList({
  views,
  products,
  emptyText,
  limit,
  end,
  onShowMore,
}: {
  views: readonly RowView[];
  products: readonly ProductOption[];
  emptyText: string;
  limit: number;
  end: DoneListEnd;
  onShowMore: () => void;
}) {
  const hasBeenEmpty = useHasBeenEmpty(views.length);
  // 前の描画の件数。件数が変わった描画で入る行は、「さらに表示」で足した行である。
  const shownLimit = useRef(limit);
  useEffect(() => {
    shownLimit.current = limit;
  }, [limit]);
  return (
    <ListOrEmpty
      empty={views.length === 0}
      emptyState={<EmptyState text={emptyText} />}
      list={
        <div className="pt-6">
          {/* 最初からある行は動かさず、読み直しと「さらに表示」で後から入った行だけを伸ばす。 */}
          {/* 地を光らせるのは、読み直しで入った行だけにする。押して足した行は、どれが増えたかを、人が知っているため。 */}
          <PlainList
            views={views}
            shared={{
              products,
              showMark: products.length >= 2,
              reordering: false,
            }}
            weight="quiet"
            animateFirstRows={hasBeenEmpty}
            growIn
            litRows={shownLimit.current === limit}
          />
          {/* 読んでいる間も、前の一覧とボタンを出したまま待つ(待ちの表示は出さない)。 */}
          {end === "more" && (
            <div className="mt-4 flex justify-center">
              <Button variant="ghost" onClick={onShowMore}>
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
  );
}
