import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  approvePreparation,
  type PreparationAction,
  type PreparationActionFailure,
  type RepositorySummary,
  requestPreparationDraft,
  sendPreparationAction,
  type ShownPreparation,
} from "@/client/features/products/api/products-api";
import { preparationFailureMessage } from "@/client/features/products/lib/preparation-text";
import { focusRowIfLost } from "@/client/features/products/lib/row-focus";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { createSingleFlight } from "@/client/lib/single-flight";
import type { ApprovalConfig } from "@/shared/api-types";

/**
 * 設定の案の「案を作る」「作り直す」「やめる」と、確かめの順番待ちの「中止」を送る関数と、送っている間の状態と、承認を送る関数を返す。
 *
 * 成功したら、プロダクトを読み直して、新しい状態を出す。トーストは出さない。行の表示が替わることで伝わるため。
 * 押したボタンが表示ごと消えたら、その行のリポジトリのリンクへフォーカスを移す。
 * 失敗したら、理由ごとの文をエラーのトーストで出す(`preparationFailureMessage`)。
 * 見せた後に試みか版が替わっていたとき(409)と、リポジトリかプロダクトがなくなっていたとき(404)は、
 * 画面の状態がサーバーと違うので、読み直してから知らせる。
 * 続けて押されても、1回だけ送る。
 *
 * 承認(`approve`)は、確かめのダイアログが送る。成功、409、404 のときは読み直してから、結果を返す。
 * 知らせとフォーカスは、ダイアログが受け持つ。409 と 404 は、閉じ終えてからトーストで知らせ、欄の誤り(400)と、通信かサーバーの失敗は、入力を残したまま出すため。
 *
 * @param productId リポジトリが属するプロダクトの ID。
 * @param repository 行のリポジトリ。
 * @returns 送る `act`(操作と、画面が見せた試みの ID と版を渡す)、試みのないリポジトリに案を作らせる `draft`、送っている操作 `acting`(なければ null)、それが少し続いたか `pending`、
 *   承認を送る `approve`(ダイアログが開いたときの試みの ID と版と、承認する設定を渡す。結果を返す)、確かめのダイアログの開閉 `dialog`。
 */
export function usePreparation(
  productId: string,
  repository: RepositorySummary,
) {
  const router = useRouter();
  const dialog = useScreenDialog();
  const [acting, setActing] = useState<PreparationAction | null>(null);
  const pending = usePendingDelay(acting !== null);
  const [flight] = useState(() => createSingleFlight<void>());
  const { id, fullName } = repository;

  // 操作を送り、結果に応じて読み直す。続けて押されても、1回だけ送る。
  const run = useCallback(
    (
      action: PreparationAction,
      send: () => Promise<{ readonly ok: true } | PreparationActionFailure>,
    ) => {
      void flight(async () => {
        setActing(action);
        const result = await send();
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
    [flight, router, fullName],
  );

  const act = useCallback(
    (action: Exclude<PreparationAction, "draft">, shown: ShownPreparation) => {
      run(action, () => sendPreparationAction(action, productId, id, shown));
    },
    [run, productId, id],
  );

  const draft = useCallback(() => {
    run("draft", () => requestPreparationDraft(productId, id));
  }, [run, productId, id]);

  const approve = useCallback(
    async (
      shown: ShownPreparation,
      config: ApprovalConfig,
      claudeMd: boolean,
    ) => {
      const result = await approvePreparation(
        productId,
        id,
        shown,
        config,
        claudeMd,
      );
      if (
        result.ok ||
        result.reason === "stale" ||
        result.reason === "not_found"
      ) {
        await router.invalidate().catch(() => undefined);
      }
      return result;
    },
    [productId, id, router],
  );

  return { act, draft, acting, pending, approve, dialog };
}
