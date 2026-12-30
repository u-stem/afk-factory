import { useEffect, useState } from "react";

/** 待ちがこの時間続いたら、待ちの表示(保存中の表示、画面を移る線、骨組み)を出す。 */
export const PENDING_DELAY_MS = 300;

/**
 * 保存が少し続いたかを返す。速い保存で、保存中の表示が一瞬だけ出るのを防ぐ。
 *
 * @param saving 保存の途中か。
 * @param held true のあいだは、今の値のまま変えない。保存に成功して閉じる動きの途中に、表示が替わらないようにするため。
 * @returns `saving` が `PENDING_DELAY_MS` より長く続いていれば true。
 */
export function usePendingDelay(saving: boolean, held = false): boolean {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (held) return;
    if (!saving) {
      setPending(false);
      return;
    }
    const timer = setTimeout(() => setPending(true), PENDING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [saving, held]);
  // 下ろすエフェクトは描画の後に動くので、保存が終わった描画では、ここで false にする。
  // 閉じる動きの途中に開き直したとき、回る印が1フレームだけ残って見えないようにするため。
  return saving && pending;
}
