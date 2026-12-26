import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

/**
 * 画面の移動と読み直しの、読み込みが済んで画面に届くたびに、`listener` を呼ぶ。
 *
 * 中身の変わらない読み直しでも呼ぶ。そのときは、データの参照も替わらず、描き直しも起きない(`router.tsx` の `defaultStructuralSharing`)。
 * 読み直せたことを知りたいときは、参照を比べず、これを使う。
 * 読み込みの失敗を loader が隠したとき(最後に読めた値で答えたとき)も呼ぶ。
 *
 * @param listener 呼ぶ関数。最後に描いたときのものを呼ぶ。
 */
export function useOnLoaded(listener: () => void): void {
  const router = useRouter();
  const notify = useEffectEvent(listener);
  useEffect(() => router.subscribe("onResolved", () => notify()), [router]);
}
