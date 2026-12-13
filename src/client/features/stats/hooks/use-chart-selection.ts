import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useState,
} from "react";

import type { ChartHandlers } from "@/client/features/stats/components/trend-chart-view";
import {
  selectionAfterKey,
  slotIndexOf,
} from "@/client/features/stats/lib/chart-selection";

// 指した要素から、区切りの枠(`data-slot-index`)を探して、その位置を返す。
function slotUnder(
  event: ReactPointerEvent<HTMLElement>,
  count: number,
): number | undefined {
  const target = event.target;
  if (!(target instanceof Element)) return undefined;
  return slotIndexOf(
    target.closest<HTMLElement>("[data-slot-index]")?.dataset["slotIndex"],
    count,
  );
}

/**
 * 棒グラフで選んでいる区切りと、その選びを替える操作を持つ。
 *
 * - 指す(ポインターが枠の上を動く)と押す(タッチを含む): 指した区切りの枠を選ぶ。枠の外なら、そのままにする
 * - ポインターが外へ出る: 選びを外す。ただし、タッチでは外さない。指を離した直後に、読み出しが消えるため
 * - キー: 左右の矢印、Home、End、Escape(`selectionAfterKey`)
 * - フォーカスが外れる: 選びを外す。タッチで選んだ読み出しも、ほかを押せば消える
 *
 * @param count 区切りの数。
 * @returns 選んでいる区切りの位置(なければ undefined)と、グラフに付ける関数。
 */
export function useChartSelection(count: number): {
  selected: number | undefined;
  handlers: ChartHandlers;
} {
  const [chosen, setChosen] = useState<number | undefined>(undefined);
  // 期間を替えて区切りの数が変わったら、選びを外す。範囲の外の区切りを指さないため。
  const selected = chosen !== undefined && chosen < count ? chosen : undefined;
  const select = (event: ReactPointerEvent<HTMLElement>) => {
    const index = slotUnder(event, count);
    if (index !== undefined) setChosen(index);
  };
  const handlers: ChartHandlers = {
    onPointerMove: select,
    onPointerDown: select,
    onPointerLeave: (event) => {
      if (event.pointerType !== "touch") setChosen(undefined);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const result = selectionAfterKey(selected, event.key, count);
      if (result.handled) event.preventDefault();
      setChosen(result.selected);
    },
    onBlur: () => setChosen(undefined),
  };
  return { selected, handlers };
}
