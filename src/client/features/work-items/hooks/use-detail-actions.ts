import { useMemo, useState } from "react";

import type {
  Run,
  WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import {
  type ActionControl,
  useConfirmAction,
  useItemAction,
} from "@/client/features/work-items/hooks/use-item-action";
import {
  hidesResume,
  itemActionsOf,
  requestAvailabilityOf,
  splitActionsForBar,
  splitActionsForPhone,
  withoutSplitRetry,
} from "@/client/features/work-items/lib/item-actions";
import type { SaidAnswer } from "@/client/features/work-items/lib/question-answers";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { hasGithubEntry } from "@/shared/request-entry-text";
import { isRevisionRun } from "@/shared/run-labels";

/**
 * 詳細の画面が開くダイアログの、開閉の状態。
 * 状態は呼んだ部品ごとに持ち、部品が外れると一緒に消える(`useScreenDialog`)。
 *
 * @returns ダイアログごとの開閉。文書のやり直しは、一緒に伝える答えを添えて、`openGateRedo` か `openRequirementsRedo` で開く。
 */
export function useDetailDialogs() {
  const edit = useScreenDialog();
  const request = useScreenDialog();
  const gateRedo = useScreenDialog();
  // 文書のやり直しのダイアログを開いたときの、注文と一緒に伝える答え。
  const [redoAnswers, setRedoAnswers] = useState<readonly SaidAnswer[]>([]);
  const requirementsRedo = useScreenDialog();
  const mockupRedo = useScreenDialog();
  const closeAndRetry = useScreenDialog();
  const closeAndCancel = useScreenDialog();
  const withdraw = useScreenDialog();
  return {
    edit,
    request,
    gateRedo,
    redoAnswers,
    openGateRedo: (answers: readonly SaidAnswer[]) => {
      setRedoAnswers(answers);
      gateRedo.setOpen(true);
    },
    openRequirementsRedo: (answers: readonly SaidAnswer[]) => {
      setRedoAnswers(answers);
      requirementsRedo.setOpen(true);
    },
    requirementsRedo,
    mockupRedo,
    closeAndRetry,
    closeAndCancel,
    withdraw,
  };
}

/** 詳細の画面のダイアログ。 */
export type DetailDialogSet = ReturnType<typeof useDetailDialogs>;

// 押すと、API を呼ばずに、ダイアログを開く操作。保存中の表示は出さない。
function useOpensDialog(setOpen: (open: boolean) => void): ActionControl {
  return useMemo(
    () => ({
      saving: false,
      pending: false,
      start: async () => setOpen(true),
    }),
    [setOpen],
  );
}

/**
 * 詳細の画面の、状態の操作。上の帯のボタン、「…」のメニュー、⌘K のコマンドが、同じ操作を共有する。
 *
 * @param item 操作するタスク。
 * @param run 今の実行。着手待ちは undefined。
 * @param dialogs 操作が開くダイアログ。
 * @returns 操作ごとの状態(`controls`)と始める関数(`starts`)、今できる操作(`actions`)、
 *   帯に置く操作(`bar`)と「…」のメニューへ移す操作(`overflow`)、帯を詰める狭い幅か(`compact`)。
 *   `confirmWithdraw` は、取り消しの確認ダイアログを閉じて、取り消しを始める。
 */
export function useDetailActions(
  item: Pick<
    WorkItemDetail,
    | "id"
    | "title"
    | "status"
    | "kind"
    | "changeRequest"
    | "confirmRunId"
    | "splitParent"
  >,
  run: Run | undefined,
  dialogs: DetailDialogSet,
) {
  // 今の実行が修正の実行なら、中止しても元に戻せない(タスクは確認待ちに戻る)。
  const actionTarget = {
    id: item.id,
    title: item.title,
    revising: isRevisionRun(run),
  };
  const hold = useItemAction(actionTarget, "hold");
  const release = useItemAction(actionTarget, "release");
  const pause = useItemAction(actionTarget, "pause");
  const resume = useItemAction(actionTarget, "resume");
  const cancel = useItemAction(actionTarget, "cancel");
  const retry = useItemAction(actionTarget, "retry");
  const withdraw = useItemAction(actionTarget, "withdraw");
  // 調査の結果を完了にする。画面が見せた結果の実行の ID を送り、やり直して替わった結果を、読まずに完了にしない。
  const confirm = useConfirmAction(item.id, item.confirmRunId);
  // GitHub のコメントを含む依頼は、取り消すと、そのコメントをもう受け取らない。確認を出してから取り消す。
  const { setOpen: setWithdrawOpen } = dialogs.withdraw;
  const queuedHasGithub =
    item.changeRequest !== null && hasGithubEntry(item.changeRequest.entries);
  const withdrawControl = useMemo<ActionControl>(
    () =>
      queuedHasGithub
        ? {
            saving: withdraw.saving,
            pending: withdraw.pending,
            start: async () => setWithdrawOpen(true),
          }
        : withdraw,
    [queuedHasGithub, withdraw, setWithdrawOpen],
  );
  // 「修正依頼」は、API を呼ばずに、ダイアログを開く。
  const requestChanges = useOpensDialog(dialogs.request.setOpen);
  // 確認待ちの「やり直す」も、確認のダイアログを開く。PR を閉じるので、押しただけでは進めない。
  const closeAndRetry = useOpensDialog(dialogs.closeAndRetry.setOpen);
  // 確認待ちの「中止」も、確認のダイアログを開く。PR を閉じるので、押しただけでは進めない。
  const closeAndCancel = useOpensDialog(dialogs.closeAndCancel.setOpen);
  const controls = useMemo(
    () => ({
      hold,
      release,
      pause,
      resume,
      cancel,
      retry,
      requestChanges,
      closeAndRetry,
      closeAndCancel,
      withdraw: withdrawControl,
      confirm,
    }),
    [
      hold,
      release,
      pause,
      resume,
      cancel,
      retry,
      requestChanges,
      closeAndRetry,
      closeAndCancel,
      withdrawControl,
      confirm,
    ],
  );
  const resumeHidden = hidesResume(run);
  const request = requestAvailabilityOf(item);
  // サブタスクに分けた親は、やり直せないので、「やり直す」を置かない。
  const actions = useMemo(
    () =>
      withoutSplitRetry(
        itemActionsOf(
          item.status,
          resumeHidden,
          request,
          item.confirmRunId !== null,
        ),
        item.splitParent,
      ),
    [item.status, resumeHidden, request, item.confirmRunId, item.splitParent],
  );
  // 上の帯には2つまで、スマホの幅では、下に浮かせる1つだけを置く。収まらない分は、「…」のメニューへ移す。⌘K には、どちらの操作も並べる。
  const onPhone = usePhoneWidth();
  const { bar, overflow } = useMemo(
    () =>
      onPhone
        ? splitActionsForPhone(item.status, actions)
        : splitActionsForBar(actions),
    [actions, onPhone, item.status],
  );
  // コマンドは、始める関数だけを見る。保存中の表示が替わるたびに、コマンドを作り直さないため。
  // `controls` と同じ鍵を、同じ順に持つ。`controls` は保存中の表示が替わるたびに作り直され、ここは作り直されない。
  const starts = useMemo(
    () => ({
      hold: hold.start,
      release: release.start,
      pause: pause.start,
      resume: resume.start,
      cancel: cancel.start,
      retry: retry.start,
      requestChanges: requestChanges.start,
      closeAndRetry: closeAndRetry.start,
      closeAndCancel: closeAndCancel.start,
      withdraw: withdrawControl.start,
      confirm: confirm.start,
    }),
    [
      hold.start,
      release.start,
      pause.start,
      resume.start,
      cancel.start,
      retry.start,
      requestChanges.start,
      closeAndRetry.start,
      closeAndCancel.start,
      withdrawControl.start,
      confirm.start,
    ],
  );
  const confirmWithdraw = () => {
    dialogs.withdraw.setOpen(false);
    void withdraw.start();
  };
  return {
    controls,
    starts,
    actions,
    bar,
    overflow,
    confirmWithdraw,
  };
}
