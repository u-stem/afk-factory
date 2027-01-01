import { useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";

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
} from "@/client/features/products/api/products-api";
import {
  canRetryScheduledCheckSave,
  runScheduledCheckFailureMessage,
  saveScheduledCheckFailureMessage,
} from "@/client/features/products/lib/scheduled-check-form";
import type { CheckAction } from "@/client/features/products/lib/scheduled-check-view";
import { useBackTarget } from "@/client/hooks/use-back-target";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import type { ScreenLink } from "@/client/lib/back-target";
import { focusMainHeading, isFocusLost } from "@/client/lib/main-content";
import { returnToList } from "@/client/lib/return-to-list";
import {
  SCHEDULED_CHECKS_PATH,
  scheduledCheckPath,
} from "@/shared/scheduled-check-path";

/** 点検の一覧の、見出しとパス。詳細の「戻る」が、直前の画面がわからないときに指す。 */
export const SCHEDULED_CHECKS_SCREEN: ScreenLink = {
  title: "点検",
  href: SCHEDULED_CHECKS_PATH,
};

/** 設定を送る操作。`approve` は今のコマンドを承認する。ほかは、承認してあるコマンドのまま、有効か無効にする。 */
type SaveAction = "approve" | "disable" | "enable";

/** 点検の詳細の操作の、今の状態と、始める関数。 */
export type CheckActionControl = {
  /** 終わるのを待っている操作。なければ undefined。 */
  readonly running: CheckAction | undefined;
  /** 待ちが少し続いたか。速い応答で、回る印が一瞬だけ出ないように、遅らせて true にする。 */
  readonly pending: boolean;
  readonly start: (action: CheckAction) => Promise<void>;
};

/**
 * 点検の詳細の操作を扱う。
 *
 * 無効にするときは、承認してあるコマンドのまま送る。サーバーは設定ファイルを読まずに受けるので、ファイルを読めない間も無効にできる。
 * 「今すぐ点検」は、終わるのを待たない。結果は、画面の読み直しで出る。
 * どれも、終えたら読み直す。押したボタンが消えたら、フォーカスを見出しへ移す。
 * 設定ファイルから消えた点検の設定を消すと、画面ごとなくなるので、一覧へ戻る。承認するコマンドがもうないので、元に戻す操作は出さない。
 * 待っている間に押しても、何もしない。
 *
 * @param input `row` は点検。`configure` は設定の窓を開く関数。`recheck` は設定ファイルを読み直す関数。
 */
export function useScheduledCheckActions(input: {
  readonly row: ProductScheduledCheckRow & { readonly name: string };
  readonly configure: () => void;
  readonly recheck: () => Promise<void>;
}): CheckActionControl {
  const { row, configure, recheck } = input;
  const { name, product, repository, registration, setting } = row;
  const router = useRouter();
  const back = useBackTarget(SCHEDULED_CHECKS_SCREEN);
  // 状態は描画まで反映されないので、続けて押したかは ref で見る。
  const busy = useRef(false);
  const [running, setRunning] = useState<CheckAction>();
  const pending = usePendingDelay(running !== undefined);

  // 断られたときも、今の状態を出すために読み直す。
  const reload = () => router.invalidate().catch(() => undefined);

  const save = async (action: SaveAction) => {
    // 承認するのは、押した人が見ていたコマンドである。
    const command =
      action === "approve" ? registration?.run : setting?.approvedCommand;
    if (setting === null || command === undefined) return;
    const result = await saveScheduledCheck(product.id, {
      repositoryId: repository.id,
      name,
      command,
      enabled: action === "approve" ? setting.enabled : action === "enable",
      schedule: setting.schedule,
      passGhLogin: setting.passGhLogin,
    });
    await reload();
    if (result.ok) return;
    const message = saveScheduledCheckFailureMessage(result);
    if (canRetryScheduledCheckSave(result.reason)) {
      notifyRetryableError(message, () => void latestStart.current(action));
    } else {
      notifyError(message);
    }
  };

  const run = async () => {
    if (setting === null) return;
    const result = await runScheduledCheck(product.id, setting.id);
    await reload();
    if (result.ok) return;
    const message = runScheduledCheckFailureMessage(result.reason);
    if (result.reason === "network" || result.reason === "server") {
      notifyRetryableError(message, () => void latestStart.current("run"));
    } else {
      notifyError(message);
    }
  };

  const remove = async () => {
    if (setting === null) return;
    const result = await deleteScheduledCheck(product.id, setting.id);
    if (!result.ok && result.reason !== "not_found") {
      notifyError("点検の設定を削除できませんでした");
      return;
    }
    await returnToList(
      router,
      {
        detail: scheduledCheckPath({
          productId: product.id,
          repository: repository.fullName,
          name,
        }),
        list: SCHEDULED_CHECKS_PATH,
      },
      back,
    );
    notifyDone({ quoted: name, after: "の設定を削除しました" });
  };

  const actions: Readonly<Record<CheckAction, () => Promise<void>>> = {
    approve: () => save("approve"),
    disable: () => save("disable"),
    enable: () => save("enable"),
    run,
    recheck,
    remove,
    configure: async () => configure(),
  };

  const start = async (action: CheckAction) => {
    if (busy.current) return;
    busy.current = true;
    setRunning(action);
    try {
      await actions[action]();
    } finally {
      busy.current = false;
      setRunning(undefined);
      // 読み直した画面が描かれてから調べる。
      requestAnimationFrame(() => {
        if (isFocusLost(document.activeElement)) focusMainHeading();
      });
    }
  };

  // 「もう一度」は、最後に読んだ点検で送る。失敗した回の値で送ると、その後に変えた設定を、古い値に戻してしまうため。
  const latestStart = useRef(start);
  useLayoutEffect(() => {
    latestStart.current = start;
  });

  return { running, pending, start };
}
