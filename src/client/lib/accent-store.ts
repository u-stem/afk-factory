import { flushSync } from "react-dom";

import { ACCENT_STORAGE_KEY, type AccentId } from "@/client/lib/accent";
import { withoutTransitions } from "@/client/lib/color-switch";

function saveAccent(accent: AccentId) {
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // 保存できなくても、今の画面には色が効いているので、何もしない。
  }
}

/**
 * アクセント色の状態を作る。設定画面とコマンドパレットが同じ値を見るために使う。
 *
 * @param initial 最初のアクセント色。
 * @returns 状態を読む関数と変える関数。どれも `this` を使わないので、取り出して渡してよい。
 *   `subscribe` は変化を知らせる相手を足し、外す関数を返す。
 *   `getSnapshot` は今の色。
 *   `setAccent` は色を `<html>` に当てて保存し、`subscribe` した相手に知らせる。
 */
export function createAccentStore(initial: AccentId) {
  let accent = initial;
  const listeners = new Set<() => void>();

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => accent,
    setAccent: (next: AccentId) => {
      accent = next;
      saveAccent(next);
      // 属性の書き換えと、画面への反映を、同じ transition なしの区間に入れる。
      // 区間の外に出ると、transition のある要素だけが遅れて、混ざった色を経由する。
      withoutTransitions(() => {
        document.documentElement.dataset.accent = next;
        // 属性を外す前に、新しい色で描き直させるため、同期で反映する。
        flushSync(() => {
          for (const listener of listeners) listener();
        });
      });
    },
  };
}
