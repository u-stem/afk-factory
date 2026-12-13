import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(listener: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function getSnapshot() {
  return window.matchMedia(QUERY).matches;
}

// サーバー側の描画(テストの `renderToStaticMarkup`)には、設定がない。動かす側を既定にする。
function getServerSnapshot() {
  return false;
}

/**
 * OS で動きを減らす設定になっているか。設定が変わったら、開いたままの画面にもすぐ反映する。
 *
 * motion の `useReducedMotion` は、部品を描いたときに一度だけ読む。
 * アプリの枠に置いたまま外さない部品(追加のダイアログなど)では、設定の変更が届かないので、こちらを使う。
 *
 * @returns 動きを減らす設定なら true。
 */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
