import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { createSingleFlight } from "@/client/lib/single-flight";

/**
 * 読めなかった「ワークフローの変更」の一覧を、読み直す関数と、読んでいる間かを返す。
 *
 * 詳細の画面ごと読み直す。止めた実行かは、タスクと実行で決まるため。
 * 読めたら、押したボタンは一覧に替わって消える。フォーカスは、節が見出しへ移す。
 * また読めなければ、同じ表示のまま、ボタンが押せる状態に戻る。
 * 続けて押されても、1回だけ読む。
 *
 * @returns 読み直す `reload`、読んでいる間か `reloading`、それが少し続いたか `pending`。
 */
export function useCiFilesReload() {
  const router = useRouter();
  const [reloading, setReloading] = useState(false);
  const pending = usePendingDelay(reloading);
  const [flight] = useState(() => createSingleFlight<void>());

  const reload = useCallback(() => {
    void flight(async () => {
      setReloading(true);
      await router.invalidate().catch(() => undefined);
      setReloading(false);
    });
  }, [flight, router]);

  return { reload, reloading, pending };
}
