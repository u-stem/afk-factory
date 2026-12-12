import { useLayoutEffect, useRef } from "react";

import {
  type LogPosition,
  shouldFollow,
} from "@/client/features/work-items/lib/work-log";

// 新しい行が高さを伸ばして入る間(`ROW_PRESENCE`)、終わりへ付いていく時間(ms)。伸びきる前に1回だけ動かすと、終わりに届かないため。
const FOLLOW_DURATION_MS = 400;

// 人が動かしたとみなす、前の位置とのずれ(px)。小数の端数で、止めてしまわないため。
const USER_SCROLL_PX = 2;

function viewport() {
  const root = document.documentElement;
  return {
    scrollTop: window.scrollY,
    clientHeight: window.innerHeight,
    scrollHeight: root.scrollHeight,
  };
}

/**
 * 件が増えたとき、画面が終わりにいれば、増えた分の終わりへ付いていく。終わりにいなければ、動かさない。
 *
 * 付いていくかは、描き直す前の画面で決める(描いた後は、増えた分だけ、終わりから離れて見える)。決め方は `shouldFollow` にある。
 * 最初に開いたとき、実行を替えたとき、件が増えないとき、`enabled` でないときは、動かさない。
 * 付いていく間に人がスクロールしたら、すぐやめる。
 *
 * @param position 見せている実行の ID と、件の数。
 * @param enabled 付いていってよいか。見せている実行が進行中のときだけ真にする。
 */
export function useFollowBottom(position: LogPosition, enabled: boolean): void {
  const seen = useRef(position);
  const follow = useRef(false);
  if (
    seen.current.runId !== position.runId ||
    seen.current.count !== position.count
  ) {
    follow.current = shouldFollow({
      previous: seen.current,
      next: position,
      enabled,
      metrics: viewport,
    });
    seen.current = position;
  }
  useLayoutEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    const start = performance.now();
    let last = Number.NaN;
    let frame = 0;
    const step = () => {
      // 前の枠で自分が置いた位置から動いていれば、人が動かしたので、やめる。
      if (
        !Number.isNaN(last) &&
        Math.abs(window.scrollY - last) > USER_SCROLL_PX
      ) {
        return;
      }
      window.scrollTo({ top: document.documentElement.scrollHeight });
      last = window.scrollY;
      if (performance.now() - start < FOLLOW_DURATION_MS) {
        frame = requestAnimationFrame(step);
      }
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [position.runId, position.count]);
}
