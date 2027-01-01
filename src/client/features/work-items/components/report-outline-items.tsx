import { Fragment } from "react";

import type { OutlineItem } from "@/client/components/outline";
import type { OutlineEntry } from "@/client/features/work-items/lib/report-outline";

/**
 * 報告の目次の項目を、画面の目次(`Outline`)に渡す形にする。
 *
 * 調査内容の題は、エージェントが書いた文なので、文字として出す。バッククォートで囲んだ名前だけを、コードの字体にする。
 * 目次は1行に切るので、改行のしかたは決めない(`WrappedText` を通さない)。リンクは作らない。
 *
 * @param entries 目次の項目(`reportOutlineOf`)。
 */
export function outlineItemsOf(
  entries: readonly OutlineEntry[],
): OutlineItem[] {
  return entries.map((entry) => ({
    id: entry.id,
    level: entry.level,
    label: entry.label.map((part, index) => (
      // 片の並びは描くたびに同じなので、位置を鍵にする。
      <Fragment key={index}>
        {part.code ? (
          <code className="font-mono text-[12px]">{part.text}</code>
        ) : (
          part.text
        )}
      </Fragment>
    )),
  }));
}
