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

/**
 * 統計の画面の枠。見出し、絞り込みと期間の選択欄、タブと、その本文を持つ。
 *
 * タブをまたいで残るよう、すべてのタブの親のルートが描く。タブの下線が、作り直されずに滑って移るようにするため。
 * 絞り込みと期間は、すべてのタブで共有する。
 * 絞り込みの欄は、広い幅では上の帯の期間の左に、スマホの幅では見出しの下に置く。狭い帯には、3つの欄が収まらないため。
 * `scope` は絞り込みの選択欄(`ScopeSelects`)、`period` は選んでいる期間、`tab` は開いているタブ、`links` はタブごとの行き先(`linkOptions` で作り、期間と絞り込みを引き継ぐ)、
 * `onChangePeriod` は期間を選んだときに呼ぶ関数である。
 * `body` は、タブの本文か、その代わりのもの(数字を待つ間の骨組みなど)を描く。スマホの幅では、隣のタブの分も、見せる前に描く(`TabBodies`)。
 * `children` は、見せているタブのルートを置く所で、何も描かない。
 */
export function StatsPage({
  scope,
  period,
  tab,
  links,
  onChangePeriod,
  body,
  children,
}: {
  scope: ReactNode;
  period: StatsPeriod;
  tab: StatsTab;
  links: Readonly<Record<StatsTab, LinkOptions>>;
  onChangePeriod: (period: StatsPeriod) => void;
  body: (tab: StatsTab) => ReactNode;
  children: ReactNode;
}) {
  const current = STATS_TABS.findIndex((item) => item.tab === tab);
  const onPhoneWidth = usePhoneWidth();
  return (
    <Page
      title="統計"
      // 長く流しても、期間を替えられるようにする。広い幅では、いつもどおり流れる。
      pinsHeader={onPhoneWidth}
      toolbar={
        <div className="flex items-center gap-2">
          {!onPhoneWidth && scope}
          <PeriodSelect period={period} onChange={onChangePeriod} />
        </div>
      }
      underTitle={
        // 選べるものがなければ、中身が空になるので、余白も取らない。
        onPhoneWidth && (
          <div className="mt-3 flex flex-wrap gap-2 empty:hidden">{scope}</div>
        )
      }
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
                // タブの下線から最初の節までを、ほかのタブの画面と同じ広さにする。
                <div className="pt-9">
                  {shown && children}
                  {body(item.tab)}
                </div>
              )
            );
          },
        },
      }}
    />
  );
}
