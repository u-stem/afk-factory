import { useSyncExternalStore } from "react";

import { parseAccent } from "@/client/lib/accent";
import { createAccentStore } from "@/client/lib/accent-store";

// 設定画面とコマンドパレットが同じ値を見るよう、状態はモジュールで 1 つだけ持つ。
// 初期値は、インラインスクリプトが描画前に付けた属性から読む(ちらつき対策 F2)。
const store = createAccentStore(
  parseAccent(document.documentElement.dataset.accent ?? null),
);

/**
 * アクセント色を扱う。どこから呼んでも同じ状態を共有する。
 *
 * @returns 今のアクセント色と、色を選んで画面に当て、保存する `setAccent`。
 */
export function useAccent() {
  return {
    accent: useSyncExternalStore(store.subscribe, store.getSnapshot),
    setAccent: store.setAccent,
  };
}
