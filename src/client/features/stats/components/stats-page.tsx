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
import { usePhoneWidth } from "@/client/hooks/use-phone-width";

// タブの下線から最初の節までを、ほかのタブの画面と同じ広さにする。中身がない側は、広さを取らせない。
const BODY_CLASS = "pt-9 empty:hidden";

/**
 * 統計の画面の枠。見出し、期間の選択欄、タブと、その本文を持つ。
 *
 * タブをまたいで残るよう、すべてのタブの親のルートが描く。タブの下線が、作り直されずに滑って移るようにするため。
 * 期間は、すべてのタブで共有する。
 * `period` は選んでいる期間、`tab` は開いているタブ、`links` はタブごとの行き先(`linkOptions` で作り、期間を引き継ぐ)、
 * `onChangePeriod` は期間を選んだときに呼ぶ関数である。
 * `body` は、タブの本文を描く。スマホの幅では、隣のタブの分も、見せる前に描く(`TabBodies`)。
 * `children` は、本文の代わりに出すもの(数字を待つ間の骨組みなど)で、ふだんは空である。
 */
export function StatsPage({
  period,
  tab,
  links,
  onChangePeriod,
  body,
  children,
}: {
  period: StatsPeriod;
  tab: StatsTab;
  links: Readonly<Record<StatsTab, LinkOptions>>;
  onChangePeriod: (period: StatsPeriod) => void;
  body: (tab: StatsTab, shown: boolean) => ReactNode;
  children: ReactNode;
}) {
  const current = STATS_TABS.findIndex((item) => item.tab === tab);
  return (
    <Page
      title="統計"
      // 長く流しても、期間を替えられるようにする。広い幅では、いつもどおり流れる。
      pinsHeader={usePhoneWidth()}
      toolbar={<PeriodSelect period={period} onChange={onChangePeriod} />}
      tabs={{
        list: (
          <PageTabs
            label="表示"
            tabs={STATS_TABS.map((item) => ({
              label: item.label,
              link: links[item.tab],
            }))}
            current={current}
          />
        ),
        panels: {
          count: STATS_TABS.length,
          current,
          render: (index, shown) => {
            const item = STATS_TABS[index];
            return (
              item !== undefined && (
                <div className={BODY_CLASS}>{body(item.tab, shown)}</div>
              )
            );
          },
        },
      }}
    >
      <div className={BODY_CLASS}>{children}</div>
    </Page>
  );
}
