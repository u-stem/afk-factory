import { Link, type LinkOptions } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";

import {
  BoxedRows,
  BoxedSection,
} from "@/client/features/stats/components/boxed-section";
import {
  overviewSummaries,
  type OverviewSummary,
} from "@/client/features/stats/lib/overview-summary";
import type { StatsTab } from "@/client/features/stats/lib/stats-tabs";
import type { Metrics } from "@/shared/api-types";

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
  return (
    <BoxedSection
      title={title}
      action={() => (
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
      )}
    >
      <BoxedRows rows={rows} />
    </BoxedSection>
  );
}
