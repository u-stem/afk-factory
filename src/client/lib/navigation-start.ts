import type {
  AnyRouter,
  ParsedLocation,
  RouterEvents,
} from "@tanstack/react-router";

/** 移り始めの知らせの中身。移る前と移る先の位置、パスやハッシュが変わるか。 */
export type NavigationStart = RouterEvents["onBeforeLoad"];

/**
 * 直接開いた画面を、着いたと記録される前に離れたときに、移る前の位置を補う。
 *
 * ルーターは、着いた位置(`resolvedLocation`)を、画面が出て読み込みがすべて終わってから記録する。
 * 開いた直後に読み直す画面では、この間が延び、その間に移ると、移る前の位置が無いままになる。
 * 置き換え(`redirect`)と読み直しは、履歴の中の位置が変わらないので、離れたとはみなさない。
 *
 * @param opened 開いた画面の位置。
 * @param historyIndex 移る先か、移った先の、履歴の中の位置。
 * @returns 開いた画面を離れていれば `opened`。開いた画面のままなら undefined。
 */
export function openedIfLeft(
  opened: ParsedLocation,
  historyIndex: number,
): ParsedLocation | undefined {
  return opened.state.__TSR_index === historyIndex ? undefined : opened;
}

/**
 * 画面の移り始めを受け取る。移り始めには、まだ前の画面が出ている。
 *
 * `onBeforeNavigate` は使わない。ルーターは、置き換え(`redirect`)が1度起きると、
 * 内部の印(`stores.redirect`)を消さないため、その後の移動では、このイベントを二度と出さない。
 * `@tanstack/react-router` 1.170.18 が引き込む `@tanstack/router-core` 1.171.15 で確認した。
 * `onBeforeLoad` は、同じ場所で、同じ中身で、その印に関わらず出る。
 *
 * 置き換えが起きる移動では、移る先を変えて2度知らせる(置き換える前の先、置き換えた後の先)。
 * 2度目も、移り始めの時点では、前の画面は変わらず出ている。
 * 受け取る側は、2度呼ばれても壊れないように書く(閉じるだけの処理は、そのままでよい)。
 * `router.invalidate()` も知らせる。パスは変わらないので、`pathChanged` で見分ける。
 * 直接開いた画面を、着いたと記録される前に離れたときも、移る前の位置を渡す(`openedIfLeft`)。
 *
 * @param router 知らせを受け取るルーター。
 * @param listener 移り始めに呼ぶ関数。
 * @returns 受け取りをやめる関数。
 */
export function subscribeNavigationStart(
  router: Pick<AnyRouter, "subscribe" | "latestLocation">,
  listener: (event: NavigationStart) => void,
): () => void {
  const opened = router.latestLocation;
  return router.subscribe("onBeforeLoad", (event) => {
    const fromLocation =
      event.fromLocation ??
      openedIfLeft(opened, event.toLocation.state.__TSR_index);
    listener(fromLocation === undefined ? event : { ...event, fromLocation });
  });
}
