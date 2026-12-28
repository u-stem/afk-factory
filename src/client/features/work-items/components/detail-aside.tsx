import type { ReactNode } from "react";

import { ReportOutline } from "@/client/features/work-items/components/report-outline";
import type { outlineEntriesFor } from "@/client/features/work-items/lib/report-outline";

/**
 * 詳細の、本文の横の欄。属性を並べ、結果のタブでは、その下に目次を置く。スマホの幅では使わない。
 *
 * 広い幅では、欄は画面に貼り付く。欄が右下のアシスタントのボタンの上までに収まらないときは、目次だけを欄の中で流す。
 * 目次は、広い幅だけ、ここに出す。狭い幅の目次は、タブの下にある。属性の下に置くと、タブより先に長い並びが来るため。
 */
export function DetailAside({
  properties,
  outline,
}: {
  /** 属性の並び(`DetailProperties`)。 */
  properties: ReactNode;
  outline: ReturnType<typeof outlineEntriesFor>;
}) {
  return (
    <div className="flex flex-col @3xl:max-h-[calc(100svh-var(--header-top)-9.25rem)]">
      <div className="shrink-0">{properties}</div>
      {outline.length > 0 && (
        <ReportOutline
          variant="side"
          entries={outline}
          className="mt-7 -mr-1 -mb-1 -ml-3 hidden min-h-0 overflow-y-auto py-1 pr-1 pl-3 @3xl:block"
        />
      )}
    </div>
  );
}
