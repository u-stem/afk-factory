import { useEffect, useEffectEvent } from "react";

import type { ScreenActivity } from "@/client/hooks/use-screen-activity";

// 知らせる間隔(ミリ秒)。サーバーが「見ている」とみなす長さ(`SCREEN_WATCHED_MS`)より、十分に短くする。
const PRESENCE_INTERVAL_MS = 15 * 1000;

/**
 * 人がこの画面を使っている間、そのことをサーバーに知らせる。アプリの枠で1回だけ呼ぶ。
 *
 * サーバーは、Mac の画面を見ている間に起きたことを、スマホに送らない。
 * 知らせるのは、画面が見えていて、フォーカスがあり、前に見たときから触られたときだけである。
 * 開いたまま席を離れた画面は、知らせない。
 *
 * @param report 使っていることを知らせる関数。失敗を投げない。
 * @param readActivity 人が画面を使っている様子を読む関数(`useScreenActivity`)。
 * @param state `onPhone` はスマホの画面か。`away` は離席中か。どちらかなら、知らせない。
 */
export function useScreenPresence(
  report: () => void,
  readActivity: () => ScreenActivity,
  { onPhone, away }: { readonly onPhone: boolean; readonly away: boolean },
): void {
  const active = !onPhone && !away;
  const tell = useEffectEvent(() => {
    const { hidden, idleMs } = readActivity();
    if (!hidden && document.hasFocus() && idleMs < PRESENCE_INTERVAL_MS) {
      report();
    }
  });
  useEffect(() => {
    if (!active) return undefined;
    tell();
    const timer = setInterval(() => tell(), PRESENCE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active]);
}
