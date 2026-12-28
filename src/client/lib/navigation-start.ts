import type { AnyRouter, ParsedLocation } from "@tanstack/react-router";

import { movedToAnotherScreen } from "@/client/lib/arrival-focus";

/** 移り始めの知らせの中身。 */
export type NavigationStart = {
  /** 移り始めに出ていた画面の位置。最初の読み込みでは undefined。 */
  readonly fromLocation: ParsedLocation | undefined;
  readonly toLocation: ParsedLocation;
  /** 出ていた画面と、移る先のパスが違うか。読み直しと、問い合わせやハッシュだけの変化では false。 */
  readonly pathChanged: boolean;
};

/**
 * 画面の移り始めを受け取る。移り始めには、まだ前の画面が出ている。
 *
 * `onBeforeNavigate` は使わない。ルーターは、置き換え(`redirect`)が1度起きると、
 * 内部の印(`stores.redirect`)を消さないため、その後の移動では、このイベントを二度と出さない。
 * `@tanstack/react-router` 1.170.18 が引き込む `@tanstack/router-core` 1.171.15 で確認した。
 * `onBeforeLoad` は、同じ場所で、同じ中身で、その印に関わらず出る。
 *
 * 移る前の位置は、ルーターの知らせのままには使わず、実際に出ている画面から決める。
 * ルーターが知らせるのは、着いたと記録した位置(`resolvedLocation`)で、記録は、画面が出て読み込みがすべて終わってからになる。
 * 自動の読み直しが重なると、この間が延び、その間は、1つ前の画面にいることになってしまう。
 *
 * 置き換えが起きる移動では、移る先を変えて2度知らせる(置き換える前の先、置き換えた後の先)。
 * 2度目も、移り始めの時点では、前の画面は変わらず出ている。
 * 受け取る側は、2度呼ばれても壊れないように書く(閉じるだけの処理は、そのままでよい)。
 * `router.invalidate()` も知らせる。パスは変わらないので、`pathChanged` で見分ける。
 *
 * @param router 知らせを受け取るルーター。
 * @param listener 移り始めに呼ぶ関数。
 * @returns 受け取りをやめる関数。
 */
export function subscribeNavigationStart(
  router: Pick<AnyRouter, "subscribe" | "latestLocation" | "state">,
  listener: (event: NavigationStart) => void,
): () => void {
  // 最後に移り始めた先。最初は、開いた画面。
  let latest: ParsedLocation = router.latestLocation;
  let shown: ParsedLocation | undefined;
  return router.subscribe("onBeforeLoad", ({ fromLocation, toLocation }) => {
    // 最後の先がまだ出ていないのは、読み込みの途中で次へ移ったときと、置き換えの2度目と、404 の画面(子のマッチを持たない)である。
    shown = isShown(router, latest) ? latest : (fromLocation ?? shown);
    latest = toLocation;
    listener({
      fromLocation: shown,
      toLocation,
      pathChanged:
        shown === undefined ||
        movedToAnotherScreen(shown.pathname, toLocation.pathname),
    });
  });
}

// その位置の画面が、今出ているか。マッチは、画面を描き替えるときに、新しいものに替わる。
function isShown(router: Pick<AnyRouter, "state">, location: ParsedLocation) {
  const page = router.state.matches.at(-1);
  return (
    page !== undefined &&
    !movedToAnotherScreen(page.pathname, location.pathname)
  );
}
