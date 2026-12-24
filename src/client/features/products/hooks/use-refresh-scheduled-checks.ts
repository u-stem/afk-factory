import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

import {
  type ProductDetail,
  refreshScheduledChecks,
} from "@/client/features/products/api/products-api";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { createSingleFlight } from "@/client/lib/single-flight";

/**
 * 設定のファイルを読み直して、定期の確認の行を新しくする関数と、その状態を返す。
 *
 * 節を開いたときと、リポジトリを足したか外したときは、自分で読み直す。人は「再確認」でも読み直せる。
 * 読み直しは GitHub に問い合わせるので、数秒かかることがある。その間も、前に読めた行を出しておく。
 * 続けて頼まれても、読み直しは1回だけ動かす。
 *
 * @param product 節のプロダクト。
 * @returns 読み直す `refresh`、読み直している間か `refreshing`、それが少し続いたか `pending`、読み直せなかった理由の文 `failure`(なければ undefined)。
 */
export function useRefreshScheduledChecks(product: ProductDetail) {
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const pending = usePendingDelay(refreshing);
  const [flight] = useState(() => createSingleFlight<void>());
  const { id } = product;
  const repositories = product.repositories.map((row) => row.id).join(" ");

  const refresh = useCallback(
    () =>
      flight(async () => {
        setRefreshing(true);
        const result = await refreshScheduledChecks(id);
        // 確かめられなくても、確かめられた分の行は新しくなっているので、いつも読み直す。
        await router.invalidate().catch(() => undefined);
        setFailure(
          result.ok || result.reason === "not_found"
            ? undefined
            : recheckFailureMessage(result),
        );
        setRefreshing(false);
      }),
    [flight, id, router],
  );

  useEffect(() => {
    if (repositories !== "") void refresh();
  }, [refresh, repositories]);

  return { refresh, refreshing, pending, failure };
}
