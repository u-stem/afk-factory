import { useRouterState } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";

import { staleData } from "@/client/lib/stale-data";

/**
 * 今出している画面のどれかが、読み直しに失敗したか、サーバーにつながらないまま開いて、前に読めた値のままかを返す。
 *
 * 出しているルートだけを見る。画面を移った後に、前の画面の分が残っていても、知らせない。
 * 読み直しが成功すれば、false に戻る。
 *
 * @returns 1つでも前の値のままなら true。
 */
export function useStaleData(): boolean {
  const stale = useSyncExternalStore(staleData.subscribe, staleData.snapshot);
  // 文字列にして選ぶ。配列を選ぶと、ルーターの状態が変わるたびに、描き直すため。
  const routeIds = useRouterState({
    select: (state) => state.matches.map((match) => match.routeId).join(" "),
  });
  return routeIds.split(" ").some((id) => stale.has(id));
}
