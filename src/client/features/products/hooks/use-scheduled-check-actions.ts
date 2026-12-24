import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import {
  notifyDone,
  notifyError,
  notifyRetryableError,
} from "@/client/components/toaster";
import {
  deleteScheduledCheck,
  saveScheduledCheck,
  type SaveScheduledCheckFailure,
  type ScheduledCheckRow,
} from "@/client/features/products/api/products-api";
import {
  focusScheduledCheckIfLost,
  scheduledCheckSelector,
} from "@/client/features/products/lib/scheduled-check-focus";
import {
  saveScheduledCheckFailureMessage,
  scheduledCheckKey,
  scheduledCheckSubject,
} from "@/client/features/products/lib/scheduled-check-form";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { createSingleFlight } from "@/client/lib/single-flight";
import { createUndoableRemoval } from "@/client/lib/undoable-removal";

type Setting = NonNullable<ScheduledCheckRow["setting"]>;
type RemovalRequest = {
  readonly productId: string;
  readonly row: ScheduledCheckRow;
  readonly name: string;
  readonly setting: Setting;
};

const DELETE_FAILED_MESSAGE = "定期の確認の設定を削除できませんでした。";

function deletedMessage(row: ScheduledCheckRow): string {
  return `「${scheduledCheckSubject(row)}」の設定を削除しました。`;
}

function isConnectionFailure(
  reason: SaveScheduledCheckFailure["reason"],
): boolean {
  return reason === "network" || reason === "server";
}

const deleteWithUndo = createUndoableRemoval<
  RemovalRequest,
  SaveScheduledCheckFailure
>({
  remove: ({ productId, setting }) =>
    deleteScheduledCheck(productId, setting.id),
  // 消す前に認めていたコマンドで戻す。その間にファイルのコマンドが変わっていれば、サーバーが断る。
  restore: ({ productId, row, name, setting }) =>
    saveScheduledCheck(productId, {
      repositoryId: row.repository.id,
      name,
      command: setting.approvedCommand,
      enabled: setting.enabled,
      schedule: setting.schedule,
      passGhLogin: setting.passGhLogin,
    }),
  removingKey: ({ setting }) => setting.id,
  restoringKey: ({ setting }) => setting.id,
  listPath: ({ productId }) => `/products/${productId}/settings`,
  restoredSelector: ({ row }) => scheduledCheckSelector(scheduledCheckKey(row)),
  removedMessage: ({ row }) => deletedMessage(row),
  removeFailedMessage: DELETE_FAILED_MESSAGE,
  restoreFailedMessage: saveScheduledCheckFailureMessage,
  canRetryRestore: isConnectionFailure,
  // 断られたときは、ファイルかほかの設定が変わっているので、今の行を出す。
  reloadsOnRestoreFailure: (reason) => !isConnectionFailure(reason),
});

/**
 * 定期の確認の行の、ダイアログを開かない操作(新しいコマンドを認める、設定を削除)を返す。
 *
 * 設定の削除は、登録がファイルにあれば「元に戻す」で戻せる。ファイルから消えた行は、認めるコマンドがもうないので、戻せない。
 * どちらも、終えたら行を読み直す。押したボタンが消えたら、フォーカスを行の名前へ移す。
 *
 * @param productId プロダクトの ID。
 * @param row 行。
 * @returns 新しいコマンドを認める `approve`、認めている間か `approving`、それが少し続いたか `pending`、設定を削除する `remove`。
 */
export function useScheduledCheckActions(
  productId: string,
  row: ScheduledCheckRow,
) {
  const router = useRouter();
  const [approving, setApproving] = useState(false);
  const pending = usePendingDelay(approving);
  const [flight] = useState(() => createSingleFlight<void>());
  const key = scheduledCheckKey(row);

  const approve = useCallback((): void => {
    const { setting, registration, name } = row;
    if (setting === null || registration === null || name === null) return;
    void flight(async () => {
      setApproving(true);
      const result = await saveScheduledCheck(productId, {
        repositoryId: row.repository.id,
        name,
        // 押した人が見ていたコマンド。
        command: registration.run,
        enabled: setting.enabled,
        schedule: setting.schedule,
        passGhLogin: setting.passGhLogin,
      });
      // 断られたときも、今のコマンドを出すために読み直す。
      await router.invalidate().catch(() => undefined);
      if (!result.ok) {
        const message = saveScheduledCheckFailureMessage(result);
        if (isConnectionFailure(result.reason)) {
          notifyRetryableError(message, approve);
        } else {
          notifyError(message);
        }
      }
      setApproving(false);
      focusScheduledCheckIfLost(key);
    });
  }, [flight, key, productId, router, row]);

  const remove = useCallback(async (): Promise<void> => {
    const { setting, name } = row;
    if (setting === null || name === null) return;
    if (row.registration !== null) {
      await deleteWithUndo(router, { productId, row, name, setting });
      focusScheduledCheckIfLost(key);
      return;
    }
    await flight(async () => {
      const result = await deleteScheduledCheck(productId, setting.id);
      if (!result.ok && result.reason !== "not_found") {
        notifyError(DELETE_FAILED_MESSAGE);
        return;
      }
      await router.invalidate().catch(() => undefined);
      if (result.ok) notifyDone(deletedMessage(row));
    });
  }, [flight, key, productId, router, row]);

  return { approve, approving, pending, remove };
}
