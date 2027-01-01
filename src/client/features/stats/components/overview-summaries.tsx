import type { LinkOptions } from "@tanstack/react-router";

import {
  BoxedRows,
  BoxedSection,
} from "@/client/features/stats/components/boxed-section";
import { SectionLink } from "@/client/features/stats/components/section-link";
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
        <SectionLink
          link={link}
          text="詳しく見る"
          name={`${title}を詳しく見る`}
        />
      )}
    >
      <BoxedRows rows={rows} />
    </BoxedSection>
  );
}
