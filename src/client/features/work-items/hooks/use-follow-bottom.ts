import { useEffect, useLayoutEffect, useRef } from "react";

import {
  type LogPosition,
  shouldFollow,
} from "@/client/features/work-items/lib/work-log";
import { noteOwnScroll } from "@/client/lib/own-scroll";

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
 * 件が足されたとき、画面が終わりにいれば、増えた分の終わりへ付いていく。終わりにいなければ、動かさない。
 *
 * 付いていくかは、描き直す前の画面で決める(描いた後は、増えた分だけ、終わりから離れて見える)。決め方は `shouldFollow` にある。
 * 最初に開いたとき、実行を替えたとき、件が足されないとき、進行中でなかった実行では、動かさない。
 * 付いていく間に人がスクロールしたら、すぐやめる。
 * 付いていく動きは、次の動きを始めるときと、画面を離れるときにだけ止める。付いていかない描画では、続いている動きを止めない。
 *
 * 見せていない間(隣のタブに用意しているだけのとき)は、実行がないものとして扱う。見せ始めたときも、実行を替えたときと同じく、動かさない。
 *
 * @param log 見せている実行の ID と、いちばん後ろの件の鍵と、実行が進行中か。`shown` は、ログを見せているか。
 */
export function useFollowBottom({
  shown,
  ...log
}: LogPosition & { readonly shown: boolean }): void {
  const position = shown ? log : { ...log, runId: null };
  const seen = useRef(position);
  const follow = useRef(false);
  const frame = useRef(0);
  if (
    seen.current.runId !== position.runId ||
    seen.current.lastId !== position.lastId
  ) {
    follow.current = shouldFollow({
      previous: seen.current,
      next: position,
      metrics: viewport,
    });
    seen.current = position;
  }
  useLayoutEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    // 続いている動きは、新しい動きに替える。
    cancelAnimationFrame(frame.current);
    const start = performance.now();
    let last = Number.NaN;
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
      noteOwnScroll(last);
      if (performance.now() - start < FOLLOW_DURATION_MS) {
        frame.current = requestAnimationFrame(step);
      }
    };
    step();
  }, [position.runId, position.lastId]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
}
