import type { LinkOptions } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Page } from "@/client/components/page";
import { PageTabs } from "@/client/components/page-tabs";
import { PeriodSelect } from "@/client/features/stats/components/period-select";
import type { StatsPeriod } from "@/client/features/stats/lib/stats-period";
import {
  STATS_TABS,
  type StatsTab,
} from "@/client/features/stats/lib/stats-tabs";

/**
 * 統計の画面の枠。見出し、期間の選択欄、PR とレビューと変更とモデルと監査のタブを持ち、開いているタブの本文を `children` に描く。
 *
 * 5つのタブをまたいで残るよう、5つのタブの親のルートが描く。タブの下線が、作り直されずに滑って移るようにするため。
 * 期間は5つのタブで共有する。
 * `period` は選んでいる期間、`tab` は開いているタブ、`links` はタブごとの行き先(`linkOptions` で作り、期間を引き継ぐ)、
 * `onChangePeriod` は期間を選んだときに呼ぶ関数である。
 */
export function StatsPage({
  period,
  tab,
  links,
  onChangePeriod,
  children,
}: {
  period: StatsPeriod;
  tab: StatsTab;
  links: Readonly<Record<StatsTab, LinkOptions>>;
  onChangePeriod: (period: StatsPeriod) => void;
  children: ReactNode;
}) {
  return (
    <Page
      title="統計"
      toolbar={<PeriodSelect period={period} onChange={onChangePeriod} />}
      tabs={
        <PageTabs
          label="表示"
          tabs={STATS_TABS.map((item) => ({
            label: item.label,
            link: links[item.tab],
          }))}
          current={STATS_TABS.findIndex((item) => item.tab === tab)}
        />
      }
    >
      {/* タブの下線から最初の節までを、一覧のタブと同じ広さにする。 */}
      <div className="pt-9">{children}</div>
    </Page>
  );
}
