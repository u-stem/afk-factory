import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { retryWorkItem } from "@/client/features/work-items/api/work-items-api";
import { retryFailureOf } from "@/client/features/work-items/lib/retry";
import { createSingleFlight } from "@/client/lib/single-flight";

type Router = ReturnType<typeof useRouter>;

async function retryItem(router: Router, id: string): Promise<void> {
  const result = await retryWorkItem(id);
  if (result.ok) {
    // 戻したことは、状態の表示が待機中に替わることで伝わるので、トーストは出さない。
    // 読み直しに失敗しても、戻すことはできている。
    await router.invalidate().catch(() => undefined);
    return;
  }
  const failure = retryFailureOf(result.reason);
  // 状態が変わっていたときは、読み直して今の状態を出してから知らせる。
  if (failure.reload) await router.invalidate().catch(() => undefined);
  notifyError(failure.message);
}

/**
 * 失敗か中止の作業項目を、待機中に戻す関数を返す。
 *
 * 成功したら、読み直しを待って解決する。トーストは出さない。状態の表示が結果であるため。
 * 失敗したら、エラーのトーストで知らせる。状態が変わっていたときは、読み直してから知らせる。
 *
 * @param item 戻す作業項目。
 * @returns 戻す関数。項目が変わらなければ、同じ関数を返す。
 *   戻している途中に呼ばれたら、新しくは戻さず、戻している途中の Promise を返す(ボタンとコマンドパレットが、本当に終わるまで待つため)。
 */
export function useRetryWorkItem(item: {
  readonly id: string;
}): () => Promise<void> {
  const router = useRouter();
  // 戻している途中なら、その処理の Promise を返す。部品ごとに1つ持ち、項目が変わっても持ち続ける。
  const [retryOnce] = useState(() => createSingleFlight<void>());
  const { id } = item;
  return useCallback(
    () => retryOnce(() => retryItem(router, id)),
    [retryOnce, router, id],
  );
}
