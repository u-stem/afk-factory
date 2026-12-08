import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import {
  recheckRepository,
  type RepositorySummary,
} from "@/client/features/products/api/products-api";
import { recheckFailureMessage } from "@/client/features/products/lib/repository-blocker-text";
import { focusRowIfLost } from "@/client/features/products/lib/row-focus";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { createSingleFlight } from "@/client/lib/single-flight";

/**
 * 使えない理由の帯の「確かめ直す」を送る関数と、送っている間の状態を返す。
 *
 * 終えたら、プロダクトを読み直して、新しい状態を出す。成功しても、トーストは出さない。使えないままでも成功で、帯の文が替わるだけである。
 * 確かめ直せなかったときは、理由の文を `failure` に持つ。人が次に確かめ直すか、帯の理由が替わるまで残す。
 * 理由が替わったら消すのは、古い文が、後で同じ帯に戻ったときに現れないため。
 * 続けて押されても、確かめ直しは1回だけ動かす。
 * リポジトリかプロダクトがもうなければ(404)、文を出さずに読み直す。
 *
 * @param productId リポジトリが属するプロダクトの ID。
 * @param repository 行のリポジトリ。
 * @returns 確かめ直す `recheck`、確かめ直している間か `checking`、それが少し続いたか `pending`、確かめ直せなかった理由 `failure`(なければ undefined)。
 */
export function useRepositoryCheck(
  productId: string,
  repository: RepositorySummary,
) {
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState<
    { readonly message: string; readonly key: string } | undefined
  >(undefined);
  const pending = usePendingDelay(checking);
  const [flight] = useState(() => createSingleFlight<void>());
  const { id, fullName, blocker } = repository;
  // 帯の理由が替わったら、前の失敗の文は見せない。
  const key = blocker === null ? "" : JSON.stringify(blocker);
  const failure = failed?.key === key ? failed.message : undefined;

  const recheck = useCallback(() => {
    void flight(async () => {
      setChecking(true);
      setFailed(undefined);
      const result = await recheckRepository(productId, id);
      if (result.ok || result.reason === "not_found") {
        await router.invalidate().catch(() => undefined);
        focusRowIfLost(fullName);
      } else {
        setFailed({ message: recheckFailureMessage(result), key });
      }
      setChecking(false);
    });
  }, [flight, productId, id, router, fullName, key]);

  return { recheck, checking, pending, failure };
}
