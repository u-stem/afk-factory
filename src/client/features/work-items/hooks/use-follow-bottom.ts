import { useLayoutEffect, useRef } from "react";

import { shouldStickToBottom } from "@/client/features/work-items/lib/work-log";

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
 * 終わりにいるかは、描き直す前の画面で決める(描いた後は、増えた分だけ、終わりから離れて見える)。
 * 最初に開いたときと、件が増えないときは、動かさない。
 * 付いていく間に人がスクロールしたら、すぐやめる。
 *
 * @param count 件の数。
 */
export function useFollowBottom(count: number): void {
  const seen = useRef(count);
  const follow = useRef(false);
  if (seen.current !== count) {
    if (count > seen.current) follow.current = shouldStickToBottom(viewport());
    seen.current = count;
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
  }, [count]);
}
