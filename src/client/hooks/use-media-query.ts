import { useCallback, useSyncExternalStore } from "react";

/**
 * メディアクエリに当たるかを返す。画面の大きさが変わると、描き直す。
 *
 * @param query メディアクエリ。描画ごとに同じ文字列を渡す。
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
  );
}
