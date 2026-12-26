import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  ItemLinkRow,
  ItemLinkSection,
} from "@/client/features/work-items/components/item-link-list";
import {
  childDependsText,
  childrenCountText,
} from "@/shared/children-progress-text";
import { ATTRIBUTE_LABELS } from "@/shared/work-item-labels";

// ごみ箱のサブ項目に添える文字。ごみ箱のサブ項目は、詳細を開けないので、リンクにしない。
const TRASHED_TEXT = "ごみ箱";

// サブ項目の題の後ろに添える文字。ごみ箱にあることと、頼る前のサブ項目を言う。どちらもなければ undefined。
function childNoteOf(
  child: WorkItemDetail["children"][number],
  items: WorkItemDetail["children"],
): string | undefined {
  const depends = childDependsText(child, items);
  const notes = [
    ...(child.deleted ? [TRASHED_TEXT] : []),
    ...(depends === undefined ? [] : [depends]),
  ];
  return notes.length === 0 ? undefined : notes.join(" · ");
}

/**
 * サブ項目に分けた親の、状況のタブの「サブ項目」のまとまり。知らせの下、回の並びの上に置く。
 *
 * 見出しの横に、サブ項目の進み具合を「2 / 4 完了」の形で出す。ごみ箱のサブ項目は、分母に入れ、分子に入れない(`childrenProgress`)。
 * サブ項目の行は、順番の順に並べる。前のサブ項目に頼るサブ項目は、「AFK-21 の後」を淡く添える(`childDependsText`)。
 * ごみ箱のサブ項目は、開けないので、リンクにせず、「ごみ箱」を添える。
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
                  progress === null ? undefined : childrenCountText(progress)
                }
              >
                {items.map((child) => (
                  <li key={child.id}>
                    <ItemLinkRow
                      item={child}
                      note={childNoteOf(child, items)}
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
