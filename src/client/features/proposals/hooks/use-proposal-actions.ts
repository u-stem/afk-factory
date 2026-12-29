import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import {
  dismissToast,
  notifyDone,
  notifyError,
  notifySuccess,
  notifyUndoable,
} from "@/client/components/toaster";
import {
  fetchProposalDraft,
  updateAuditTreatment,
} from "@/client/features/proposals/api/proposals-api";
import {
  DECISION_FAILURE_TEXT,
  dismissedText,
  DRAFT_FAILURE_TEXT,
  madeText,
  type ProposalAction,
  reopenedText,
} from "@/client/features/proposals/lib/proposal-actions";
import {
  proposalPath,
  PROPOSALS_PATH,
  PROPOSALS_SCREEN,
} from "@/client/features/proposals/lib/proposal-path";
import { useBackTarget } from "@/client/hooks/use-back-target";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { useSeededAddDialog } from "@/client/hooks/use-seeded-add-dialog";
import { isOnScreen } from "@/client/lib/arrival-focus";
import type { BackTarget } from "@/client/lib/back-target";
import { focusMainHeading } from "@/client/lib/main-content";
import { focusLeftByUndo, focusRestoredElement } from "@/client/lib/undo-focus";
import type { AuditProposalTreatment } from "@/shared/api-types";

type Router = ReturnType<typeof useRouter>;

// 案の番号ごとの、見送ったことを知らせたトースト。同じ案をもう一度決めたら閉じる。古い「元に戻す」が、新しい決定を上書きしないため。
const undoToasts = new Map<number, string | number>();

function closeUndoToast(number: number): void {
  const toast = undoToasts.get(number);
  if (toast !== undefined) dismissToast(toast);
  undoToasts.delete(number);
}

// 履歴を戻り、着いた画面の読み込みが終わるまで待つ。
function goBack(router: Router, steps: number): Promise<void> {
  return new Promise((resolve) => {
    const stop = router.subscribe("onResolved", () => {
      stop();
      resolve();
    });
    router.history.go(-steps);
  });
}

// 決めた案の詳細から、一覧へ戻る。一覧の読み込みは、移動の中で終わる。
// 一覧から来ていれば、ブラウザの「戻る」と同じく戻り、流した位置を保つ。続けて次の案を決められるようにするため。
// 決めている間にほかの画面へ移っていたら、その画面から動かさず、読み直すだけにする。
async function returnToList(
  router: Router,
  number: number,
  back: BackTarget,
): Promise<void> {
  if (!isOnScreen(router.state.location.pathname, proposalPath(number))) {
    await router.invalidate().catch(() => undefined);
    return;
  }
  if (
    back.historySteps !== undefined &&
    isOnScreen(back.href, PROPOSALS_PATH)
  ) {
    await goBack(router, back.historySteps);
    return;
  }
  await router
    .navigate({ to: PROPOSALS_PATH, replace: true })
    .catch(() => undefined);
}

// 見送りを取り消し、戻した行へフォーカスを移す。行が畳んだ区切りにあれば、見出しへ移る。
async function undoDismiss(
  router: Router,
  number: number,
  before: AuditProposalTreatment,
): Promise<void> {
  // 押した直後のフォーカスの場所。通信の間に人がほかへ移していなければ、戻した行へ移す。
  const leftAt = focusLeftByUndo();
  undoToasts.delete(number);
  const result = await updateAuditTreatment(number, before);
  await router.invalidate().catch(() => undefined);
  if (!result.ok) {
    notifyError(DECISION_FAILURE_TEXT);
    return;
  }
  if (isOnScreen(router.state.location.pathname, PROPOSALS_PATH)) {
    focusRestoredElement(`[data-proposal-link="${number}"]`, leftAt);
  }
}

/** 改善案の詳細の操作の、今の状態と、始める関数。 */
export type ProposalActionControl = {
  /** 終わるのを待っている操作。なければ undefined。 */
  readonly running: ProposalAction | undefined;
  /** 待ちが少し続いたか。速い応答で、回る印が一瞬だけ出ないように、遅らせて true にする。 */
  readonly pending: boolean;
  readonly start: (action: ProposalAction) => Promise<void>;
};

/**
 * 改善案の詳細の操作を扱う。決めたら一覧へ戻り、したことをトーストで知らせる。
 *
 * 「タスクにする」は、設定の行き先が使えるなら、サーバーがすぐにタスクを作る。
 * 使えないなら、案から作った下書きで、追加のダイアログを開く。サーバーが作らなかったとき(行き先が、画面を読んだ後に消えた)も、同じである。
 * 「見送る」のトーストは、「元に戻す」を持つ。
 * 失敗したら、詳細に留まり、読み直して、エラーのトーストで知らせる。
 * 待っている間に押しても、何もしない。
 *
 * @param input `number` は案の番号。`treatment` は今の扱いで、見送りを取り消すときに戻す値である。`makesAtOnce` は、設定の行き先が使えるか。
 */
export function useProposalActions(input: {
  readonly number: number;
  readonly treatment: AuditProposalTreatment;
  readonly makesAtOnce: boolean;
}): ProposalActionControl {
  const { number, treatment, makesAtOnce } = input;
  const router = useRouter();
  const back = useBackTarget(PROPOSALS_SCREEN);
  const { openWith } = useSeededAddDialog();
  // 状態は描画まで反映されないので、続けて押したかは ref で見る。
  const busy = useRef(false);
  const [running, setRunning] = useState<ProposalAction>();
  const pending = usePendingDelay(running !== undefined);

  const leave = () => returnToList(router, number, back);

  const failed = async (message: string) => {
    await router.invalidate().catch(() => undefined);
    notifyError(message);
  };

  const openDraft = async () => {
    const draft = await fetchProposalDraft(number);
    if (!draft.ok) return failed(DRAFT_FAILURE_TEXT);
    openWith({
      from: "proposal",
      title: draft.title,
      description: draft.description,
      auditProposal: number,
      returnFocus: focusMainHeading,
      onAdded: leave,
    });
  };

  const run: Readonly<Record<ProposalAction, () => Promise<void>>> = {
    make: async () => {
      if (!makesAtOnce) return openDraft();
      const result = await updateAuditTreatment(number, "accepted");
      if (!result.ok) return failed(DECISION_FAILURE_TEXT);
      const { workItem } = result;
      if (workItem === undefined) return openDraft();
      await leave();
      notifySuccess(madeText(number, workItem.number), {
        label: "開く",
        onClick: () =>
          void router.navigate({
            to: "/items/$id",
            params: { id: workItem.id },
          }),
      });
    },
    dismiss: async () => {
      const result = await updateAuditTreatment(number, "dismissed");
      if (!result.ok) return failed(DECISION_FAILURE_TEXT);
      await leave();
      undoToasts.set(
        number,
        notifyUndoable(dismissedText(number), () => {
          void undoDismiss(router, number, treatment);
        }),
      );
    },
    reopen: async () => {
      const result = await updateAuditTreatment(number, "open");
      if (!result.ok) return failed(DECISION_FAILURE_TEXT);
      await leave();
      notifyDone(reopenedText(number));
    },
  };

  const start = async (action: ProposalAction) => {
    if (busy.current) return;
    busy.current = true;
    setRunning(action);
    closeUndoToast(number);
    try {
      await run[action]();
    } finally {
      busy.current = false;
      setRunning(undefined);
    }
  };

  return { running, pending, start };
}
