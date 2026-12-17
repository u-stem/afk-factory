import { AnimatePresence } from "motion/react";
import { useEffect, useId, useRef } from "react";

import type { RowShared } from "@/client/features/work-items/components/work-item-row";
import { Section } from "@/client/features/work-items/components/work-item-section";
import type { WorkItemOrder } from "@/client/features/work-items/hooks/use-work-item-order";
import { reorderHint } from "@/client/features/work-items/lib/reorder";
import { hasClockText } from "@/client/features/work-items/lib/run-labels";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import {
  sectionsOfTab,
  type SectionTab,
  showsSectionHeadings,
  tabOfItem,
} from "@/client/lib/list-tabs";
import { isApplePlatform } from "@/client/lib/shortcut";
import { rowNoteOf } from "@/shared/run-labels";
import {
  groupWorkItems,
  type SectionFactory,
} from "@/shared/work-item-sections";

// タブの区切りの並び。区切りは「人の出番の順」に上から並べ、項目がない区切りは出さない(groupWorkItems)。
// 見出しは、タブに項目のある状態が2つ以上あるときだけ出す(showsSectionHeadings)。
export function SectionList({
  tab,
  order,
  products,
  fixLimit,
  factory,
  animateFirstRows,
  reduceMotion,
}: {
  tab: SectionTab;
  order: WorkItemOrder;
  products: readonly ProductOption[];
  fixLimit: number | undefined;
  factory: SectionFactory | undefined;
  animateFirstRows: boolean;
  reduceMotion: boolean;
}) {
  const hintId = useId();
  // 最初の描画を終えたか。終えた後に現れた区切りは、後から入った区切りとして動かす。
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  const tabSections = sectionsOfTab(tab);
  // 並べ替える待機中がこのタブに入るかで、順位の欄を取るかを決める。
  const hasTodo = tabSections.includes("todo");
  const tabItems = order.items.filter((item) => tabOfItem(item) === tab);
  // 時刻とともに変わる文(進行中の経った時間、一時停止の解除の時刻)を出す行があるときだけ、分の境目ごとに描き直す。
  const now = useMinuteClock(
    tabItems.some((item) => item.run !== null && hasClockText(item.run)),
  );
  const notes = new Map(
    tabItems.flatMap((item) => {
      const note = rowNoteOf(item, fixLimit, now);
      return note === undefined ? [] : [[item.id, note] as const];
    }),
  );
  const sections = new Map(
    groupWorkItems(tabItems).map((section) => [section.id, section.items]),
  );
  const headingShown = showsSectionHeadings(sections.size);
  const shared: RowShared = {
    products,
    showProductColumn: products.length > 0,
    notes,
    now,
    // つかんだ行は、置いて収まり、影が消えるまで raisedIds に残る。
    reordering: order.raisedIds.size > 0,
  };
  return (
    <>
      {/* 最初からある区切りは動かさない。後から入った区切りと、空になった区切りだけを動かす。 */}
      {/* 区切りごとに出入りの枠を置き、入る区切りも消えていく区切りも、並びの中の自分の場所で動かす。 */}
      {/* 1つの枠にまとめると、消えていく区切りが元の位置に残り、後ろの区切りが入れ替わって入るため(例: 一時停止が進行中の下に入る)。 */}
      {tabSections.map((id) => {
        const items = sections.get(id);
        return (
          <AnimatePresence key={id} initial={false}>
            {items !== undefined && (
              <Section
                key={id}
                id={id}
                items={items}
                shared={shared}
                order={order}
                animateFirstRows={animateFirstRows}
                enteredLate={mounted.current}
                reduceMotion={reduceMotion}
                hintId={hintId}
                factory={factory}
                headingShown={headingShown}
              />
            )}
          </AnimatePresence>
        );
      })}
      {/* 待機中の行のリンクに結び付ける、並べ替えの操作の説明。目には見せない。 */}
      {/* 待機中の区切りが出入りしても残るよう、区切りの外に置く。 */}
      {hasTodo && (
        <p id={hintId} hidden>
          {reorderHint(isApplePlatform(navigator.userAgent))}
        </p>
      )}
      <p aria-live="polite" className="sr-only">
        {order.announcement}
      </p>
    </>
  );
}
