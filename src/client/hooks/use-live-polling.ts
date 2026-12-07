import { useEffect, useRef, useState } from "react";

import {
  shouldReloadOnTick,
  shouldReloadOnVisibilityChange,
} from "@/client/lib/reload-timing";
import { createSingleFlight } from "@/client/lib/single-flight";

/**
 * 作業が画面の外で進む間、`interval` ごとに `reload` を呼んで、表示を新しく保つ。
 * タブが見える状態に戻ったときは、周期で読み直していなくても、すぐ1回呼ぶ。
 *
 * 前の `reload` が終わっていなければ、その回は飛ばす。周期と、見える状態に戻ったときは、同じ関数を通るので、重ならない。
 * タブが隠れている間は、`whileHidden` でなければ周期で呼ばない。
 * 隠れている間も呼ぶのは、通知を出すとき。隠れたタブこそ、通知が要るときのため。隠れたタブのタイマーは、Chrome が自分で間引く。
 *
 * @param interval 読み直す間隔(ミリ秒)。読み直さないなら null。
 * @param reload 読み直す関数。失敗は握りつぶす(次の回に読み直す)。
 * @param whileHidden タブが隠れている間も周期で読み直すか。
 */
export function useLivePolling(
  interval: number | null,
  reload: () => Promise<unknown>,
  whileHidden: boolean,
): void {
  // 描画のたびに作り直される関数でも、タイマーを張り直さずに最新のものを呼ぶため。
  const latestReload = useRef(reload);
  useEffect(() => {
    latestReload.current = reload;
  }, [reload]);
  // 間隔が変わって効果が張り直されても、実行中の読み直しに重ねないよう、効果の外で持つ。
  const [singleFlight] = useState(() => createSingleFlight<unknown>());

  useEffect(() => {
    const run = () => {
      singleFlight(() => latestReload.current()).catch(() => undefined);
    };
    const polling = interval !== null;
    const timer = polling
      ? setInterval(() => {
          if (shouldReloadOnTick(document.hidden, whileHidden)) run();
        }, interval)
      : undefined;
    const onVisibilityChange = () => {
      if (shouldReloadOnVisibilityChange(document.hidden, polling, whileHidden))
        run();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [interval, whileHidden, singleFlight]);
}
