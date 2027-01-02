import { useState } from "react";

import type { ChangeSplit } from "@/client/features/stats/lib/change-breakdown";
import type { TrendMetricId } from "@/client/features/stats/lib/stats-chart";
import type { StatsTab } from "@/client/features/stats/lib/stats-tabs";

type Held = {
  readonly tab: StatsTab;
  readonly metric: TrendMetricId | undefined;
  readonly split: ChangeSplit;
};

const firstOf = (tab: StatsTab): Held => ({
  tab,
  metric: undefined,
  split: "size",
});

/**
 * 統計のタブの本文で、利用者が選ぶものを持つ。推移に出す数と、変更の表の分け方である。
 *
 * 期間を替えても残り、タブを移ると先頭に戻る。URL には書かない。
 * 数字と骨組みの両方を描く部品で呼ぶ。数字だけを描く部品に持たせると、読み込みが長引いて骨組みに替わったときに、選びが消えるため。
 *
 * @param tab 開いているタブ。
 * @returns `metric` は推移に出す数で、選んでいなければ undefined。`split` は分け方。`chooseMetric` と `chooseSplit` は、選んだときに呼ぶ関数。
 */
export function useStatsChoices(tab: StatsTab): {
  readonly metric: TrendMetricId | undefined;
  readonly split: ChangeSplit;
  readonly chooseMetric: (metric: TrendMetricId) => void;
  readonly chooseSplit: (split: ChangeSplit) => void;
} {
  const [held, setHeld] = useState(() => firstOf(tab));
  if (held.tab !== tab) setHeld(firstOf(tab));
  return {
    metric: held.metric,
    split: held.split,
    chooseMetric: (metric) => {
      setHeld((now) => ({ ...now, metric }));
    },
    chooseSplit: (split) => {
      setHeld((now) => ({ ...now, split }));
    },
  };
}
