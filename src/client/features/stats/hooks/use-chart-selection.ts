import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useState,
} from "react";

import type { ChartHandlers } from "@/client/features/stats/components/trend-chart-view";
import {
  reduceSelection,
  selectedIndexOf,
  type SelectionEvent,
} from "@/client/features/stats/lib/chart-selection";

// 指した要素から、区切りの枠(`data-slot-since`)を探して、区切りの始まりの日を返す。枠の外では undefined。
function sinceUnder(event: ReactPointerEvent<HTMLElement>): string | undefined {
  const target = event.target;
  if (!(target instanceof Element)) return undefined;
  return target.closest<HTMLElement>("[data-slot-since]")?.dataset["slotSince"];
}

/**
 * 棒グラフで選んでいる区切りと、その選びを替える操作を持つ。
 *
 * 判断は `reduceSelection` が持ち、ここは、出来事を渡して、答えを状態に置くだけである。
 * 選びは、区切りの始まりの日で持つ。数字を読み直した後に、位置が別の日を指さないようにするため。
 * その日の区切りが並びからなくなったら、選びを捨てる。区切りの数がまた増えても、古い選びが戻らないようにするため。
 *
 * @param sinces 区切りの始まりの日の並び。古い順。
 * @returns 選んでいる区切りの位置(なければ undefined)と、グラフに付ける関数。
 */
export function useChartSelection(sinces: readonly string[]): {
  selected: number | undefined;
  handlers: ChartHandlers;
} {
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const selected = selectedIndexOf(chosen, sinces);
  if (chosen !== undefined && selected === undefined) setChosen(undefined);
  const apply = (event: SelectionEvent) => {
    const result = reduceSelection(chosen, event, sinces);
    setChosen(result.selected);
    return result.handled;
  };
  const point = (event: ReactPointerEvent<HTMLElement>) => {
    apply({ type: "point", since: sinceUnder(event) });
  };
  const handlers: ChartHandlers = {
    onPointerMove: point,
    onPointerDown: point,
    onPointerLeave: (event) => {
      apply({ type: "leave", pointerType: event.pointerType });
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const handled = apply({ type: "key", pressed: event });
      if (handled) event.preventDefault();
    },
    onBlur: () => {
      apply({ type: "blur" });
    },
  };
  return { selected, handlers };
}
