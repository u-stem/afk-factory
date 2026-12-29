import { useEffect } from "react";

import {
  createPresenceReporter,
  PRESENCE_EVENTS,
} from "@/client/lib/screen-presence";

/**
 * 人がこの画面を使っている間、そのことをサーバーに知らせる。アプリの枠で1回だけ呼ぶ。
 *
 * サーバーは、Mac の画面を見ている間に起きたことを、デバイスに送らない。
 *
 * @param report 使っていることを知らせる関数。失敗を投げず、向きは変わらない。
 * @param state `onPhone` はデバイスの画面か。`away` は離席中か。どちらかなら、知らせない。
 */
export function useScreenPresence(
  report: () => void,
  { onPhone, away }: { readonly onPhone: boolean; readonly away: boolean },
): void {
  const active = !onPhone && !away;
  useEffect(() => {
    if (!active) return undefined;
    const touched = createPresenceReporter({
      now: Date.now,
      inFront: () =>
        document.visibilityState === "visible" && document.hasFocus(),
      report,
    });
    const stop = new AbortController();
    for (const name of PRESENCE_EVENTS) {
      document.addEventListener(name, touched, {
        capture: true,
        passive: true,
        signal: stop.signal,
      });
    }
    return () => stop.abort();
  }, [active, report]);
}
