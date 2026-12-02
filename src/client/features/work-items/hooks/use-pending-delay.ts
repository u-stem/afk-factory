import { useEffect, useState } from "react";

// 保存がこの時間続いたら、保存中の表示を出す。
const PENDING_DELAY_MS = 300;

/**
 * 保存が少し続いたかを返す。速い保存で、保存中の表示が一瞬だけ出るのを防ぐ。
 *
 * @param saving 保存の途中か。
 * @returns `saving` が `PENDING_DELAY_MS` より長く続いていれば true。
 */
export function usePendingDelay(saving: boolean): boolean {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!saving) {
      setPending(false);
      return;
    }
    const timer = setTimeout(() => setPending(true), PENDING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [saving]);
  return pending;
}
