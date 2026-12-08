import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { approveSetupDraft } from "@/client/features/work-items/api/work-items-api";
import { setupApprovalSnapshot } from "@/client/features/work-items/lib/setup-approval";
import type { ApprovalSnapshot } from "@/client/hooks/use-approval-form";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import type { ApprovalFailure } from "@/client/lib/approval-errors";
import type { ShownApproval } from "@/client/lib/approval-form";
import type { ApprovalConfig, RunSetup } from "@/shared/api-types";

/**
 * 初期設定の実行の、設定の案の承認のダイアログの開閉と、承認を送る関数を返す。
 *
 * 開くときに、見せた実行と版と初めの値を固定する(`setupApprovalSnapshot`)。
 * 開いている間に状態が替わっても、見せた案だけを承認するため。一度開いたら、ダイアログを置いたままにする。
 * 承認が通ったとき、見せた版が古いとき(409)、項目がもうないとき(404)は、画面を読み直してから結果を返す。
 * 知らせとフォーカスは、ダイアログが受け持つ。409 と 404 は閉じ終えてからトーストで知らせ、欄の誤り(400)と通信の失敗は入力を残したまま出すため。
 *
 * @param itemId 作業項目の ID。
 * @returns 開く `open`(実行の ID と、見せた設定の案を渡す)、固定したもの `snapshot`(開くまでは null)、承認を送る `approve`、ダイアログの開閉 `dialog`。
 */
export function useSetupApproval(itemId: string) {
  const router = useRouter();
  const dialog = useScreenDialog();
  const [snapshot, setSnapshot] = useState<ApprovalSnapshot | null>(null);

  // 開閉の関数は、描画をまたいで同じものである(`useScreenDialog`)。
  const { setOpen } = dialog;
  const open = useCallback(
    (runId: string, setup: RunSetup) => {
      setSnapshot(setupApprovalSnapshot(runId, setup));
      setOpen(true);
    },
    [setOpen],
  );

  const approve = useCallback(
    async (
      shown: ShownApproval,
      config: ApprovalConfig,
      claudeMd: boolean,
    ): Promise<{ readonly ok: true } | ApprovalFailure> => {
      // 見せた実行の ID は、開いたときに固定したものを使う。
      const result = await approveSetupDraft(
        itemId,
        shown.preparationId,
        shown.version,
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
    [itemId, router],
  );

  return { open, snapshot, approve, dialog };
}
