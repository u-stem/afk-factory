import { flushSync } from "react-dom";

import { type AccentId } from "@/client/lib/accent";
import { withoutTransitions } from "@/client/lib/color-switch";

/**
 * アクセント色を `<html>` に当て、色を使う画面に知らせる。色は 1 フレームで切り替わる。
 *
 * @param next 当てるアクセント色。
 * @param notify 色を使う画面に知らせる処理。`flushSync` で包み、属性を外す前に画面へ反映させる。
 */
export function switchAccent(next: AccentId, notify: () => void) {
  withoutTransitions(() => {
    document.documentElement.dataset.accent = next;
    flushSync(notify);
  });
}
