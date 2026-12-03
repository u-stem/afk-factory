import { useEffect, useRef } from "react";

import { createSingleFlight } from "@/client/lib/single-flight";

/**
 * `active` の間だけ、`interval` ごとに `reload` を呼ぶ。作業が画面の外で進む間、表示を新しく保つために使う。
 *
 * 前の `reload` が終わっていなければ、その回は飛ばす。
 * タブが隠れている間は呼ばず、見えたときに `active` ならすぐ1回呼ぶ。
 *
 * @param active 読み直すか。
 * @param interval 読み直す間隔(ミリ秒)。
 * @param reload 読み直す関数。失敗は握りつぶす(次の回に読み直す)。
 */
export function useLivePolling(
  active: boolean,
  interval: number,
  reload: () => Promise<unknown>,
): void {
  // 描画のたびに作り直される関数でも、タイマーを張り直さずに最新のものを呼ぶため。
  const latestReload = useRef(reload);
  useEffect(() => {
    latestReload.current = reload;
  }, [reload]);

  useEffect(() => {
    if (!active) return;
    const singleFlight = createSingleFlight<unknown>();
    const tick = () => {
      if (document.hidden) return;
      singleFlight(() => latestReload.current()).catch(() => undefined);
    };
    const timer = setInterval(tick, interval);
    // 隠れたときは tick が何もしない。見えたときは、次の周期を待たずに読み直す。
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active, interval]);
}
