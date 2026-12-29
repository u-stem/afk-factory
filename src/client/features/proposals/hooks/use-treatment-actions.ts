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
  decidedName,
  type DecidedNoun,
  decisionFailureText,
  dismissedText,
  madeText,
  type ProposalAction,
  reopenedText,
} from "@/client/features/proposals/lib/proposal-actions";
import {
  PROPOSALS_PATH,
  PROPOSALS_SCREEN,
} from "@/client/features/proposals/lib/proposal-path";
import { useBackTarget } from "@/client/hooks/use-back-target";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { returnToList } from "@/client/lib/return-to-list";
import { focusLeftByUndo, focusRestoredElement } from "@/client/lib/undo-focus";
import type { AuditProposalTreatment } from "@/shared/api-types";

type Router = ReturnType<typeof useRouter>;

// 詳細のパスごとの、見送ったことを知らせたトースト。同じものをもう一度決めたら閉じる。古い「元に戻す」が、新しい決定を上書きしないため。
const undoToasts = new Map<string, string | number>();

function closeUndoToast(path: string): void {
  const toast = undoToasts.get(path);
  if (toast !== undefined) dismissToast(toast);
  undoToasts.delete(path);
}

/** 決めるもの1つ。案か、監査が見つけた不具合である。 */
type Decided = {
  readonly noun: DecidedNoun;
  readonly number: number;
  /** 詳細のパス。 */
  readonly path: string;
  /** 今の扱い。見送りを取り消すときに戻す値である。 */
  readonly treatment: AuditProposalTreatment;
  /** 扱いを変える。「タスクにする」でサーバーがタスクを作ったら、`workItem` に返す。 */
  readonly update: (
    number: number,
    treatment: AuditProposalTreatment,
  ) => Promise<
    | {
        readonly ok: true;
        readonly workItem:
          { readonly id: string; readonly number: number } | undefined;
      }
    | { readonly ok: false }
  >;
};

// 見送りを取り消し、戻した行へフォーカスを移す。行が畳んだ区切りにあれば、見出しへ移る。
async function undoDismiss(router: Router, decided: Decided): Promise<void> {
  const { noun, number, path, treatment, update } = decided;
  // 押した直後のフォーカスの場所。通信の間に人がほかへ移していなければ、戻した行へ移す。
  const leftAt = focusLeftByUndo();
  undoToasts.delete(path);
  const result = await update(number, treatment);
  await router.invalidate().catch(() => undefined);
  if (!result.ok) {
    notifyError(decisionFailureText(noun));
    return;
  }
  if (isOnScreen(router.state.location.pathname, PROPOSALS_PATH)) {
    focusRestoredElement(`[data-proposal-link="${path}"]`, leftAt);
  }
}

/** 詳細の操作の、今の状態と、始める関数。 */
export type TreatmentActionControl = {
  /** 終わるのを待っている操作。なければ undefined。 */
  readonly running: ProposalAction | undefined;
  /** 待ちが少し続いたか。速い応答で、回る印が一瞬だけ出ないように、遅らせて true にする。 */
  readonly pending: boolean;
  readonly start: (action: ProposalAction) => Promise<void>;
};

/** 「タスクにする」を、扱いを変えずに進めるときに使う道具。 */
export type MakingTools = {
  /** 一覧へ戻る。 */
  readonly leave: () => Promise<void>;
  /** 詳細に留まり、読み直して、エラーのトーストで知らせる。 */
  readonly failed: (message: string) => Promise<void>;
};

/**
 * 案と不具合の詳細の操作を扱う。決めたら一覧へ戻り、したことをトーストで知らせる。
 *
 * 「タスクにする」は、サーバーがすぐにタスクを作る。
 * 「見送る」のトーストは、「元に戻す」を持つ。
 * 失敗したら、詳細に留まり、読み直して、エラーのトーストで知らせる。
 * 待っている間に押しても、何もしない。
 *
 * @param decided 決めるもの。
 * @param making 「タスクにする」の、サーバーに作らせない道。`first` が真なら、サーバーに頼まずに `open` を呼ぶ。偽でも、サーバーが作らなかったら呼ぶ。省くと、サーバーが作らなかったときも、一覧へ戻る。
 */
export function useTreatmentActions(
  decided: Decided,
  making?: {
    readonly first: boolean;
    readonly open: (tools: MakingTools) => Promise<void>;
  },
): TreatmentActionControl {
  const { noun, number, path, update } = decided;
  const router = useRouter();
  const back = useBackTarget(PROPOSALS_SCREEN);
  // 状態は描画まで反映されないので、続けて押したかは ref で見る。
  const busy = useRef(false);
  const [running, setRunning] = useState<ProposalAction>();
  const pending = usePendingDelay(running !== undefined);
  const name = decidedName(noun, number);

  const leave = () =>
    returnToList(router, { detail: path, list: PROPOSALS_PATH }, back);

  const failed = async (message: string) => {
    await router.invalidate().catch(() => undefined);
    notifyError(message);
  };

  const run: Readonly<Record<ProposalAction, () => Promise<void>>> = {
    make: async () => {
      const tools = { leave, failed };
      if (making?.first === true) return making.open(tools);
      const result = await update(number, "accepted");
      if (!result.ok) return failed(decisionFailureText(noun));
      const { workItem } = result;
      if (workItem === undefined) {
        return making === undefined ? leave() : making.open(tools);
      }
      await leave();
      notifySuccess(madeText(name, workItem.number), {
        label: "開く",
        onClick: () =>
          void router.navigate({
            to: "/items/$id",
            params: { id: workItem.id },
          }),
      });
    },
    dismiss: async () => {
      const result = await update(number, "dismissed");
      if (!result.ok) return failed(decisionFailureText(noun));
      await leave();
      undoToasts.set(
        path,
        notifyUndoable(dismissedText(name), () => {
          void undoDismiss(router, decided);
        }),
      );
    },
    reopen: async () => {
      const result = await update(number, "open");
      if (!result.ok) return failed(decisionFailureText(noun));
      await leave();
      notifyDone(reopenedText(name));
    },
  };

  const start = async (action: ProposalAction) => {
    if (busy.current) return;
    busy.current = true;
    setRunning(action);
    closeUndoToast(path);
    try {
      await run[action]();
    } finally {
      busy.current = false;
      setRunning(undefined);
    }
  };

  return { running, pending, start };
}
