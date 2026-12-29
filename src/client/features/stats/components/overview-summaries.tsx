import { Link, type LinkOptions } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useId } from "react";

import { ShareBarTrack } from "@/client/features/stats/components/share-bar";
import {
  overviewSummaries,
  type OverviewSummary,
} from "@/client/features/stats/lib/overview-summary";
import type { StatsTab } from "@/client/features/stats/lib/stats-tabs";
import { cn } from "@/client/lib/utils";
import type { Metrics } from "@/shared/api-types";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

/**
 * 「概要」のタブの、ほかのタブの要点。タブごとの箱を、広い幅では横に、狭い幅では縦に並べる。
 *
 * 何を並べるかは、`overviewSummaries` が決める。
 * 見出しの右の「詳しく見る」で、そのタブへ移る。読み上げの名前は、どのタブかを含める。
 *
 * @param props.metrics 期間の数字。
 * @param props.links タブごとの行き先(`linkOptions` で作り、期間を引き継ぐ)。
 */
export function OverviewSummaries({
  metrics,
  links,
}: {
  metrics: Metrics;
  links: Readonly<Record<StatsTab, LinkOptions>>;
}) {
  return (
    <div className="mt-9 grid gap-x-6 gap-y-9 @3xl:grid-cols-3">
      {overviewSummaries(metrics).map((summary) => (
        <SummaryBox
          key={summary.tab}
          summary={summary}
          link={links[summary.tab]}
        />
      ))}
    </div>
  );
}

function SummaryBox({
  summary: { title, rows },
  link,
}: {
  summary: OverviewSummary;
  link: LinkOptions;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="mb-2 flex items-baseline justify-between gap-4 text-note">
        <h2 id={headingId} className="font-semibold text-muted-foreground">
          {title}
        </h2>
        <Link
          {...link}
          aria-label={`${title}を詳しく見る`}
          // 押せる範囲を、文字の外まで広げる。スマホの指でも押せるようにするため。
          // 矢印の絵の右の余白だけ右へずらし、箱の右端にそろえる。
          className="relative -mr-1 inline-flex items-center gap-0.5 rounded-sm font-medium underline-offset-2 outline-none after:absolute after:-inset-x-2 after:-inset-y-3 hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          詳しく見る
          <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        </Link>
      </div>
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
    </section>
  );
}
