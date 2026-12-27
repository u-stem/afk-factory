import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  ItemLinkRow,
  ItemLinkSection,
} from "@/client/features/work-items/components/item-link-list";
import {
  childBlockedByText,
  childrenHeadingText,
} from "@/shared/children-progress-text";
import { ATTRIBUTE_LABELS } from "@/shared/work-item-labels";

// ごみ箱のサブ項目に添える文字。ごみ箱のサブ項目は、詳細を開けないので、リンクにしない。
const TRASHED_TEXT = "ごみ箱";

/**
 * サブ項目に分けた親の、状況のタブの「サブ項目」のまとまり。知らせの下、回の並びの上に置く。
 *
 * 見出しの横に、サブ項目の進み具合と、サブ項目にかかった費用の合計を「2 / 4 完了 · 合計 $56.43」の形で出す(`childrenHeadingText`)。ごみ箱のサブ項目は、分母に入れ、分子に入れない(`childrenProgress`)。
 * サブ項目の行は、順番の順に並べる。今止まっているサブ項目だけに、止めている項目を「ブロック元: AFK-21」と添える(`childBlockedByText`)。何も付いていなければ、ほかのサブ項目を待っていない。
 * ごみ箱のサブ項目は、開けないので、リンクにせず、「ごみ箱」を添える。着手を待たないので、ブロック元は持たない。
 * 同じタブで分ける案を承認すると、読み直しで現れるので、高さごと動かす。
 *
 * @param props `items` はサブ項目。`progress` はサブ項目の進み具合。
 */
export function ChildrenSection({
  items,
  progress,
}: {
  items: WorkItemDetail["children"];
  progress: WorkItemDetail["childrenProgress"];
}) {
  return (
    // 行の地は、文字の左端より外へ広がる。高さを動かす箱が切らないよう、箱を同じだけ広げる。
    <div className="-mx-2">
      <AnimatePresence initial={false}>
        {items.length > 0 && (
          <HeightReveal key="children">
            <div className="px-2 pb-9">
              <ItemLinkSection
                label={ATTRIBUTE_LABELS.children}
                aside={
                  progress === null
                    ? undefined
                    : childrenHeadingText(progress, items)
                }
              >
                {items.map((child) => (
                  <li key={child.id}>
                    <ItemLinkRow
                      item={child}
                      note={
                        child.deleted
                          ? TRASHED_TEXT
                          : childBlockedByText(child.blockedBy)
                      }
                      linked={!child.deleted}
                    />
                  </li>
                ))}
              </ItemLinkSection>
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
