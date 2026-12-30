import { useEffectEvent, useLayoutEffect, useRef } from "react";

import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { addSurface } from "@/client/lib/phone-back";
import type { Surface } from "@/client/lib/surface-history";

/**
 * スマホの幅で、「戻る」(端からのスワイプなど)を、画面を戻る代わりに、開いている面を閉じる操作にする。
 *
 * 面の部品(`ui/` の `Dialog`、`DropdownMenu`、`Select`)が、`BackClosesSlot` を通して呼ぶ。使う側は、呼ばなくてよい。
 * 面の中で段を進めるとき(`BottomSheet` の `step`)は、段の分も重ねて呼ぶ。
 *
 * @param depth 戻れる段の数。面なら、開いていれば 1、閉じていれば 0。
 * @param goBack 1段戻る関数。面なら閉じる。閉じられないとき(保存の途中など)は、何もしなくてよい。
 */
export function useBackCloses(depth: number, goBack: () => void): void {
  const wanted = usePhoneWidth() ? depth : 0;
  const surfaces = useRef<Surface[]>([]);
  const onGoBack = useEffectEvent(goBack);

  // 描いてすぐに載せる。遅らせると、iOS が控える「戻る先の絵」に、開いた面が写りやすくなる。
  useLayoutEffect(() => {
    const added = surfaces.current;
    while (added.length < wanted) added.push(addSurface(() => onGoBack()));
    while (added.length > wanted) added.pop()?.remove();
  }, [wanted]);

  // 開いたまま外れたとき(画面ごと外れるとき)も、片づける。
  useLayoutEffect(() => {
    const added = surfaces;
    return () => {
      for (const surface of added.current.splice(0)) surface.remove();
    };
  }, []);
}
