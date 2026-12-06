import { useEffect, useRef } from "react";

import { createSingleFlight } from "@/client/lib/single-flight";

/**
 * `active` の間だけ、`interval` ごとに `reload` を呼ぶ。作業が画面の外で進む間、表示を新しく保つために使う。
 *
 * 前の `reload` が終わっていなければ、その回は飛ばす。
 * タブが隠れている間は、`whileHidden` でなければ呼ばず、見えたときに `active` ならすぐ1回呼ぶ。
 * 隠れている間も呼ぶのは、通知を出すとき。隠れたタブこそ、通知が要るときのため。隠れたタブのタイマーは、Chrome が自分で間引く。
 *
 * @param active 読み直すか。
 * @param interval 読み直す間隔(ミリ秒)。
 * @param reload 読み直す関数。失敗は握りつぶす(次の回に読み直す)。
 * @param whileHidden タブが隠れている間も読み直すか。
 */
export function useLivePolling(
  active: boolean,
  interval: number,
  reload: () => Promise<unknown>,
  whileHidden: boolean,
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
      if (document.hidden && !whileHidden) return;
      singleFlight(() => latestReload.current()).catch(() => undefined);
    };
    const timer = setInterval(tick, interval);
    // 隠れたときは(`whileHidden` でなければ)tick が何もしない。見えたときは、次の周期を待たずに読み直す。
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active, interval, whileHidden]);
}
