import { useEffect, useState } from "react";

import { msUntilNextMinute } from "@/client/lib/minute-clock";

/**
 * 今の時刻を返し、分の境目ごとに再描画する。時刻の表示を1分ごとに変えて見せるために使う。毎秒は変えない。
 *
 * @param enabled false の間は時計を動かさず、動かしていたときの最後の時刻を返す。
 * @returns 今の時刻(エポックからのミリ秒)。
 */
export function useMinuteClock(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    // 止めていた間に古くなった時刻を、動かし始めたときに直す。
    setNow(Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(() => {
        setNow(Date.now());
        schedule();
      }, msUntilNextMinute(Date.now()));
    };
    schedule();
    return () => clearTimeout(timer);
  }, [enabled]);
  return now;
}
