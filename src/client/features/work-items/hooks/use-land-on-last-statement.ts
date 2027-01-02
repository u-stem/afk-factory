import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";

import type { RevealTarget } from "@/client/features/work-items/lib/work-log";
import { noteOwnScroll } from "@/client/lib/own-scroll";

function landOn(entryId: string | null): void {
  const row =
    entryId === null
      ? null
      : document.querySelector(`[data-log-entry="${CSS.escape(entryId)}"]`);
  if (row === null) window.scrollTo({ top: 0, behavior: "instant" });
  else row.scrollIntoView({ block: "start", behavior: "instant" });
  noteOwnScroll(window.scrollY);
}

/**
 * リンクで着いたとき、最後の文が見える位置へ移る。移る先の文がなければ、先頭へ移る。
 *
 * 先頭へ移るのは、状況のタブで見ていた位置(`resetScroll={false}`)のまま、ログの途中に着かないため。
 * 移る動きは付けない(`behavior: "instant"`)。
 * 移るのは2回である。描いた直後に1回移り、前の位置が見えないようにする。
 * もう1回は、ルーターが着いたことを知らせた後である。直接開いたとき、読み込み直したとき、履歴をたどったときは、ルーターがそこで、覚えた位置か先頭へ動かすため。
 *
 * @param reveal 移る先。移らない描画では null。
 */
export function useLandOnLastStatement(reveal: RevealTarget | null): void {
  const router = useRouter();
  // ルーターの知らせを受けるのをやめる関数。受けていなければ undefined。
  const stopWaiting = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (reveal === null) return;
    const { entryId } = reveal;
    landOn(entryId);
    const { href } = router.latestLocation;
    stopWaiting.current?.();
    stopWaiting.current = router.subscribe("onRendered", ({ toLocation }) => {
      stopWaiting.current?.();
      // 件が遅れて読めたときは、着いた知らせは済んでいる。次に受けるのは別の画面か別の回の知らせなので、動かさない。
      if (toLocation.href === href) landOn(entryId);
    });
  });
  // 着く前に外れたら、次の画面を動かさないよう、知らせを受けるのをやめる。
  useEffect(() => () => stopWaiting.current?.(), []);
}
