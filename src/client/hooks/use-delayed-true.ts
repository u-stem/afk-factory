import { useEffect, useState } from "react";

/**
 * `on` が `delayMs` より長く続いたときだけ、true を返す。`on` が false になったら、すぐ false に戻る。
 *
 * 一瞬だけ起きて、すぐ解ける状態で、表示が出入りするちらつきを防ぐために使う。出すのを遅らせるだけで、消すのは遅らせない。
 *
 * @param on 今の状態。
 * @param delayMs 状態が続いてから出すまでの時間(ミリ秒)。
 * @returns 状態が `delayMs` より長く続いていれば true。
 */
export function useDelayedTrue(on: boolean, delayMs: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!on) {
      setElapsed(false);
      return;
    }
    const timer = setTimeout(() => setElapsed(true), delayMs);
    return () => clearTimeout(timer);
  }, [on, delayMs]);
  // 下ろすエフェクトは描画の後に動くので、状態が解けた描画では、ここで false にする。
  return on && elapsed;
}
