import { type ReactNode, useId } from "react";

import { ShareBarTrack } from "@/client/features/stats/components/share-bar";
import type { DetailRow } from "@/client/features/stats/lib/stats-view";
import { cn } from "@/client/lib/utils";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

/**
 * 見出しを箱の外の上に置く節。箱は、中身(`BoxedRows`、`CompareTableView`)が持つ。
 *
 * 形は、設定の画面の箱の見出しと同じである。節の上の余白は、置く側が決める。
 *
 * @param props.title 見出し。
 * @param props.action 見出しの右に置くもの(リンク、選択)。狭い幅で並べられなければ、見出しの下に回る。見出しの要素の ID を受け取る。
 * @param props.children 箱と、その下の文。
 */
export function BoxedSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: (headingId: string) => ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-note">
        <h2 id={headingId} className="font-semibold text-muted-foreground">
          {title}
        </h2>
        {action?.(headingId)}
      </div>
      {children}
    </section>
  );
}

/**
 * 名前と値の行を並べた箱。棒を持つ行は、文字の下に、行の幅いっぱいの棒を引く。
 *
 * @param props.rows 行。
 */
export function BoxedRows({ rows }: { rows: readonly DetailRow[] }) {
  return (
    <dl className="divide-y divide-border rounded-xl border border-border text-sm">
      {rows.map((row) => (
        <div
          key={row.id}
          className={cn(
            "relative flex items-baseline justify-between gap-4 px-4 pt-3",
            // 棒のある行は、文字の下に、棒とその上の空きの分の高さを足す。
            row.bar === undefined ? "pb-3" : "pb-6",
          )}
        >
          <dt className="min-w-0 text-muted-foreground">
            {row.label}
            {/* 棒は、行の幅いっぱいに、文字の下へ置く。`dl` の中に `div` 以外を置けないので、`dt` の中の `span` で描く。 */}
            <ShareBarTrack
              bar={row.bar}
              tone="accent"
              className="absolute inset-x-4 bottom-3"
            />
          </dt>
          {/* 全角のかっこの字の空きを詰める(`halt`)。ほかの行の値と、右端をそろえるため。 */}
          <dd
            className={cn(
              "shrink-0 text-right font-medium tabular-nums [font-feature-settings:'halt']",
              row.value === METRIC_NONE_TEXT &&
                "font-normal text-muted-foreground",
            )}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
