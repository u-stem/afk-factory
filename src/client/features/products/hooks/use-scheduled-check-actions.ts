import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import {
  notifyDone,
  notifyError,
  notifyRetryableError,
} from "@/client/components/toaster";
import {
  deleteScheduledCheck,
  type ProductScheduledCheckRow,
  runScheduledCheck,
  saveScheduledCheck,
  type SaveScheduledCheckFailure,
} from "@/client/features/products/api/products-api";
import {
  focusScheduledCheckIfLost,
  scheduledCheckSelector,
} from "@/client/features/products/lib/scheduled-check-focus";
import {
  canRetryScheduledCheckSave,
  runScheduledCheckFailureMessage,
  saveScheduledCheckFailureMessage,
  scheduledCheckKey,
  scheduledCheckSubject,
} from "@/client/features/products/lib/scheduled-check-form";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import type { QuotedMessage } from "@/client/lib/quoted-message";
import { SCHEDULED_CHECKS_PATH } from "@/client/lib/scheduled-checks-path";
import { createSingleFlight } from "@/client/lib/single-flight";
import { createUndoableRemoval } from "@/client/lib/undoable-removal";

type Setting = NonNullable<ProductScheduledCheckRow["setting"]>;
/** ダイアログを開かずに保存する操作。`approve` は今のコマンドを認める。`switch_off` は、認めたコマンドを変えずに切にする。 */
type QuickSave = "approve" | "switch_off";
/** 応答を待っている操作。`run` は、すぐに流す頼み。 */
type PendingAction = QuickSave | "run";

type RemovalRequest = {
  readonly row: ProductScheduledCheckRow;
  readonly name: string;
  readonly setting: Setting;
};

const DELETE_FAILED_MESSAGE = "定期の確認の設定を削除できませんでした。";

function deletedMessage(row: ProductScheduledCheckRow): QuotedMessage {
  return {
    quoted: scheduledCheckSubject(row),
    after: "の設定を削除しました。",
  };
}

const deleteWithUndo = createUndoableRemoval<
  RemovalRequest,
  SaveScheduledCheckFailure
>({
  remove: ({ row, setting }) =>
    deleteScheduledCheck(row.product.id, setting.id),
  // 消す前に認めていたコマンドで戻す。その間にファイルのコマンドが変わっていれば、サーバーが断る。
  restore: ({ row, name, setting }) =>
    saveScheduledCheck(row.product.id, {
      repositoryId: row.repository.id,
      name,
      command: setting.approvedCommand,
      enabled: setting.enabled,
      schedule: setting.schedule,
      passGhLogin: setting.passGhLogin,
    }),
  removingKey: ({ setting }) => setting.id,
  restoringKey: ({ setting }) => setting.id,
  listPath: () => SCHEDULED_CHECKS_PATH,
  restoredSelector: ({ row }) => scheduledCheckSelector(scheduledCheckKey(row)),
  removedMessage: ({ row }) => deletedMessage(row),
  removeFailedMessage: DELETE_FAILED_MESSAGE,
  restoreFailedMessage: saveScheduledCheckFailureMessage,
  canRetryRestore: canRetryScheduledCheckSave,
  // 断られたときは、ファイルかほかの設定が変わっているので、今の行を出す。
  reloadsOnRestoreFailure: (reason) => !canRetryScheduledCheckSave(reason),
});

/**
 * 定期の確認の行の、ダイアログを開かない操作(新しいコマンドを認める、切にする、すぐに流す、設定を削除)を返す。
 *
 * 切にするときは、認めてあるコマンドのまま送る。サーバーは設定のファイルを読まずに受けるので、ファイルを読めない間も止められる。
 * 設定の削除は、登録がファイルにあれば「元に戻す」で戻せる。ファイルから消えた行は、認めるコマンドがもうないので、戻せない。
 * すぐに流す頼みは、流し終わるのを待たない。結果は、画面の読み直しで行に出る。
 * どれも、終えたら行を読み直す。押したボタンが消えたら、フォーカスを行の名前へ移す。
 *
 * @param row 行。
 * @returns 新しいコマンドを認める `approve`、切にする `switchOff`、すぐに流す `run`、応答を待っている操作 `saving`(なければ null)、それが少し続いたか `pending`、設定を削除する `remove`。
 */
export function useScheduledCheckActions(row: ProductScheduledCheckRow) {
  const router = useRouter();
  const [saving, setSaving] = useState<PendingAction | null>(null);
  const pending = usePendingDelay(saving !== null);
  const [flight] = useState(() => createSingleFlight<void>());
  const key = scheduledCheckKey(row);
  const productId = row.product.id;

  const save = useCallback(
    (kind: QuickSave): void => {
      const { setting, registration, name } = row;
      // 認めるときは、押した人が見ていたコマンド。
      const command =
        kind === "approve" ? registration?.run : setting?.approvedCommand;
      if (setting === null || command === undefined || name === null) return;
      void flight(async () => {
        setSaving(kind);
        const result = await saveScheduledCheck(productId, {
          repositoryId: row.repository.id,
          name,
          command,
          enabled: kind === "approve" && setting.enabled,
          schedule: setting.schedule,
          passGhLogin: setting.passGhLogin,
        });
        // 断られたときも、今のコマンドを出すために読み直す。
        await router.invalidate().catch(() => undefined);
        if (!result.ok) {
          const message = saveScheduledCheckFailureMessage(result);
          if (canRetryScheduledCheckSave(result.reason)) {
            notifyRetryableError(message, () => save(kind));
          } else {
            notifyError(message);
          }
        } else if (kind === "switch_off") {
          // ファイルを読めない行は、切にしても文が変わらないので、トーストで伝える。
          notifyDone({
            quoted: scheduledCheckSubject(row),
            after: "を切にしました。",
          });
        }
        setSaving(null);
        focusScheduledCheckIfLost(key);
      });
    },
    [flight, key, productId, router, row],
  );

  const run = useCallback((): void => {
    const { setting } = row;
    if (setting === null) return;
    void flight(async () => {
      setSaving("run");
      const result = await runScheduledCheck(productId, setting.id);
      // 断られたときも、流せない理由を行に出すために読み直す。
      await router.invalidate().catch(() => undefined);
      if (!result.ok) {
        const message = runScheduledCheckFailureMessage(result.reason);
        if (result.reason === "network" || result.reason === "server") {
          notifyRetryableError(message, run);
        } else {
          notifyError(message);
        }
      }
      setSaving(null);
      focusScheduledCheckIfLost(key);
    });
  }, [flight, key, productId, router, row]);

  const remove = useCallback(async (): Promise<void> => {
    const { setting, name } = row;
    if (setting === null || name === null) return;
    if (row.registration !== null) {
      await deleteWithUndo(router, { row, name, setting });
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

  return {
    approve: () => save("approve"),
    switchOff: () => save("switch_off"),
    run,
    saving,
    pending,
    remove,
  };
}
