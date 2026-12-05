import { useSyncExternalStore } from "react";

import {
  ACCENT_STORAGE_KEY,
  type AccentId,
  parseAccent,
} from "@/client/lib/accent";
import { switchAccent } from "@/client/lib/accent-switch";

function saveAccent(accent: AccentId) {
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // 保存できなくても、今の画面には色が効いているので、何もしない。
  }
}

// 設定画面とコマンドパレットが同じ値を見るよう、状態はモジュールで 1 つだけ持つ。
// 初期値は、インラインスクリプトが描画前に付けた属性から読む(ちらつき対策 F2)。
let accent: AccentId = parseAccent(
  document.documentElement.dataset.accent ?? null,
);
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return accent;
}

function setAccent(next: AccentId) {
  accent = next;
  saveAccent(next);
  // 属性を 1 回書き換えるだけで、すべてのトークンが同じフレームで切り替わる(F7)。
  // transition を止めないと、ボタンだけが遅れて混ざった色を経由する。
  switchAccent(next, () => {
    for (const listener of listeners) listener();
  });
}

/**
 * アクセント色を扱う。どこから呼んでも同じ状態を共有する。
 *
 * @returns 今のアクセント色と、色を選んで画面に当て、保存する `setAccent`。
 */
export function useAccent() {
  return { accent: useSyncExternalStore(subscribe, getSnapshot), setAccent };
}
