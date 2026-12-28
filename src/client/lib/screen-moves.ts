import type { AnyRouter } from "@tanstack/react-router";

import { screenKey } from "@/client/lib/back-target";
import { subscribeNavigationStart } from "@/client/lib/navigation-start";
import {
  type ScreenPlace,
  type ScreenTransition,
  screenTransition,
} from "@/client/lib/screen-transition";

const PHONE_WIDTH_QUERY = "(width < 48rem)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

// 移るときに閉じる、浮いた部品。閉じる動きが切り替わりと重なると、部品ごと横へ滑って見える。
const CLOSING_LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"]';

// 移り始めと、画面が替わる直前の、どちらでも確かめる。
// 移り始めにあった部品は、読み込みの間に閉じ終わることがある。直前だけで決めると、読み込みの長さで、動いたり動かなかったりする。
// 読み込みの間に開いた部品は、移り始めだけでは分からない。
function canMove(): boolean {
  return (
    window.matchMedia(PHONE_WIDTH_QUERY).matches &&
    !window.matchMedia(REDUCED_MOTION_QUERY).matches &&
    document.querySelector(CLOSING_LAYERS) === null
  );
}

/**
 * スマホの画面の切り替わりを、ルーターに任せるための設定を作る。
 *
 * ルーターより先に作る。端からのスワイプで戻ったことを、ルーターが移り始める前に知るため。
 * どちらも `popstate` を受け、先に登録した側が先に呼ばれる。
 *
 * @returns `viewTransition` は、`createRouter` の `defaultViewTransition` に渡す値。`watch` は、ルーターを作った直後に1度だけ呼ぶ関数で、画面を移り始めるたびに、切り替わりの向きを決めておく。
 */
export function createScreenMoves() {
  // 始まっている移動の向き。使ったら消す。
  let next: ScreenTransition | undefined;
  // ブラウザが自分で画面を動かして戻ったか(端からのスワイプ)。次の移動が始まるまで覚える。
  let movedByBrowser = false;
  window.addEventListener(
    "popstate",
    (event) => {
      movedByBrowser = event.hasUAVisualTransition;
    },
    { capture: true },
  );

  return {
    // 種類(`types`)の使えないブラウザでは、切り替わりそのものを使わない。
    // 種類で断れないと、動かさない移動(下の帯の切り替え、タブ、広い幅)でも始まり、その間、押す操作が届かない。
    // 裏の読み直しでは、ルーターが始めない(`invalidate` が切る)。
    viewTransition: CSS.supports("selector(:active-view-transition-type(a))")
      ? {
          types: () => {
            const type = next;
            next = undefined;
            return type !== undefined && canMove() ? [type] : false;
          },
        }
      : false,
    watch(router: AnyRouter) {
      const placeOf = (
        location: typeof router.latestLocation,
      ): ScreenPlace => ({
        pathname: location.pathname,
        historyIndex: location.state.__TSR_index,
        screen: screenKey(router.matchRoutes(location), location.pathname),
      });
      // ルーターが `types` に渡す移る前の位置は使わない。着いたと記録した位置で、読み直しが重なると遅れるため(`subscribeNavigationStart`)。
      subscribeNavigationStart(router, ({ fromLocation, toLocation }) => {
        next =
          fromLocation === undefined || movedByBrowser || !canMove()
            ? undefined
            : screenTransition(placeOf(fromLocation), placeOf(toLocation));
        movedByBrowser = false;
      });
    },
  };
}
