import { useRouter } from "@tanstack/react-router";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  approveGateDocument,
  type DesignApproval,
  fetchRuns,
} from "@/client/features/work-items/api/work-items-api";
import { gateConflictMessage } from "@/client/features/work-items/lib/gate-review";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import { createSingleFlight } from "@/client/lib/single-flight";
import type { GateDocument } from "@/shared/gate-document-text";

// 次のフレームまで待つ。読み直した画面が描かれ、節が出ていく途中かが分かってから調べるため。
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/**
 * 「この要件で進める」「この設計で進める」を送る関数と、送っている間かを返す。
 *
 * 成功したら読み直す。トーストは出さない。知らせの帯が「承認しました。」で始まる文に替わり、節が消えることで伝わるため。
 * 押したボタンは節ごと消えるので、フォーカスが行き場を失っていれば、本文の見出しへ移す。
 * 断られたとき(409)は、実行の一覧を読み直して、文を決める(`gateConflictMessage`)。
 * もう進んでいれば、文を出さずに画面を読み直す。見せた文書が替わっていたか、作業のフォルダがなければ、読み直してからエラーのトーストで知らせる。
 * タスクか実行がもうなければ(404)、文を出さずに読み直す。通信かサーバーの失敗は、接続の失敗のトーストで知らせる。
 * 読み直しで節が消えるときは、送っている表示を、消え終わるまで残す。消える途中で表示が戻るちらつきを避けるため。
 * 続けて押されても、1回だけ送る。
 *
 * @param itemId タスクの ID。
 * @param runId 止めた実行の ID。
 * @param document 承認する文書。
 * @param digest 画面が見せた文書の指紋。
 * @param present 節が残っているか(`useIsPresent`)。出ていく間は false。節の中から渡す。
 * @param design 設計の確認で一緒に送る、要件の指紋と、問いへの答え(`DesignApproval`)。
 * @param onApproved 承認が通ったときに、画面を読み直す前に呼ぶ関数。
 * @returns 送る `approve`、送っている間か `approving`、それが少し続いたか `pending`。
 */
export function useGateApproval(
  itemId: string,
  runId: string,
  document: GateDocument,
  digest: string,
  present: boolean,
  design: DesignApproval,
  onApproved: () => void,
) {
  const router = useRouter();
  const [approving, setApproving] = useState(false);
  const pending = usePendingDelay(approving);
  const [flight] = useState(() => createSingleFlight<void>());
  // 送った後に調べるので、描いたときの値を覚えておく。
  const presentRef = useRef(present);
  useLayoutEffect(() => {
    presentRef.current = present;
  }, [present]);

  const approve = useCallback(() => {
    const reload = async () => {
      await router.invalidate().catch(() => undefined);
      focusMainHeadingIfLost();
    };
    void flight(async () => {
      setApproving(true);
      const result = await approveGateDocument(
        document,
        itemId,
        runId,
        digest,
        design,
      );
      if (result.ok) onApproved();
      if (result.ok || result.reason === "not_found") {
        await reload();
      } else if (result.reason === "stale") {
        // 読み直せなかったときは、文を決められないので、接続の失敗として知らせる。
        const reread = await fetchRuns(itemId).then(
          (runs) => ({ runs }),
          () => undefined,
        );
        await reload();
        const message =
          reread === undefined
            ? connectionFailureMessage("network")
            : gateConflictMessage(
                digest,
                reread.runs,
                design.requirementsDigest,
              );
        if (message !== undefined) notifyError(message);
      } else {
        notifyError(connectionFailureMessage(result.reason));
      }
      await nextFrame();
      if (presentRef.current) setApproving(false);
    });
  }, [flight, itemId, runId, document, digest, design, onApproved, router]);

  return { approve, approving, pending };
}
