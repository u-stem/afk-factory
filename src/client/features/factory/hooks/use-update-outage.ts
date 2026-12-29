import { useEffect, useState, useSyncExternalStore } from "react";

import { factoryAnswers } from "@/client/features/factory/lib/factory-answers";
import {
  nextOutageChangeAt,
  type UpdateOutage,
  updateOutage,
} from "@/client/features/factory/lib/update-outage";

/**
 * サーバーが答えない間の、更新の見せ方を返す。
 *
 * 最後に見た更新の状態が、待ちか更新中で、そのあとサーバーが答えないときだけ、`none` 以外にする(`updateOutage`)。
 * 設定の「バージョン」の行と、ファクトリーの知らせが、同じ記録(`factoryAnswers`)から決めるので、2つは同じ時刻に替わる。
 * 見せ方が次に変わる時刻に、描き直す。
 *
 * @param kind 最後に見た更新の状態の種類。読めていなければ null。
 */
export function useUpdateOutage(kind: string | null): UpdateOutage {
  const answers = useSyncExternalStore(
    factoryAnswers.subscribe,
    factoryAnswers.snapshot,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const at = nextOutageChangeAt({ kind, answers, nowMs: Date.now() });
    if (at === null) return;
    const timer = setTimeout(
      () => setNowMs(Date.now()),
      Math.max(0, at - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [kind, answers, nowMs]);
  return updateOutage({ kind, answers, nowMs });
}
