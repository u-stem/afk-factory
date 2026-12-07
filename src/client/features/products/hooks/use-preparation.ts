import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  type PreparationAction,
  type RepositorySummary,
  sendPreparationAction,
  type ShownPreparation,
} from "@/client/features/products/api/products-api";
import { preparationFailureMessage } from "@/client/features/products/lib/preparation-text";
import { focusRowIfLost } from "@/client/features/products/lib/row-focus";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { createSingleFlight } from "@/client/lib/single-flight";

/**
 * 設定の案の「作り直す」と「やめる」を送る関数と、送っている間の状態を返す。
 *
 * 成功したら、プロダクトを読み直して、新しい状態を出す。トーストは出さない。行の表示が替わることで伝わるため。
 * 押したボタンが表示ごと消えたら、その行のリポジトリのリンクへフォーカスを移す。
 * 失敗したら、理由ごとの文をエラーのトーストで出す(`preparationFailureMessage`)。
 * 見せた後に試みか版が替わっていたとき(409)と、リポジトリかプロダクトがなくなっていたとき(404)は、
 * 画面の状態がサーバーと違うので、読み直してから知らせる。
 * 続けて押されても、1回だけ送る。
 *
 * @param productId リポジトリが属するプロダクトの ID。
 * @param repository 行のリポジトリ。
 * @returns 送る `act`(操作と、画面が見せた試みの ID と版を渡す)、送っている操作 `acting`(なければ null)、それが少し続いたか `pending`。
 */
export function usePreparation(
  productId: string,
  repository: RepositorySummary,
) {
  const router = useRouter();
  const [acting, setActing] = useState<PreparationAction | null>(null);
  const pending = usePendingDelay(acting !== null);
  const [flight] = useState(() => createSingleFlight<void>());
  const { id, fullName } = repository;

  const act = useCallback(
    (action: PreparationAction, shown: ShownPreparation) => {
      void flight(async () => {
        setActing(action);
        const result = await sendPreparationAction(
          action,
          productId,
          id,
          shown,
        );
        if (
          result.ok ||
          result.reason === "stale" ||
          result.reason === "not_found"
        ) {
          await router.invalidate().catch(() => undefined);
          focusRowIfLost(fullName);
        }
        if (!result.ok) notifyError(preparationFailureMessage(result.reason));
        setActing(null);
      });
    },
    [flight, productId, id, router, fullName],
  );

  return { act, acting, pending };
}
