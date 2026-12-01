import { useState } from "react";
import {
  ACCENT_STORAGE_KEY,
  type AccentId,
  parseAccent,
} from "@/client/lib/accent";

// インラインスクリプトが描画前に付けた属性から読む(ちらつき対策 F2)。
function readCurrentAccent(): AccentId {
  return parseAccent(document.documentElement.dataset.accent ?? null);
}

function saveAccent(accent: AccentId) {
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // 保存できなくても、今の画面には色が効いているので、何もしない。
  }
}

/**
 * アクセント色を扱う。
 *
 * @returns 今のアクセント色と、色を選んで画面に当て、保存する `setAccent`。
 */
export function useAccent() {
  const [accent, setAccentState] = useState<AccentId>(readCurrentAccent);

  const setAccent = (next: AccentId) => {
    // 属性を 1 回書き換えるだけで、すべてのトークンが同じフレームで切り替わる(F7)。
    document.documentElement.dataset.accent = next;
    setAccentState(next);
    saveAccent(next);
  };

  return { accent, setAccent };
}
