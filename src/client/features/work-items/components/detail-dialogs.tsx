import type {
  RepositorySetup,
  Run,
  WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import { ClosePullRequestDialog } from "@/client/features/work-items/components/close-pull-request-dialog";
import { EditWorkItemDialog } from "@/client/features/work-items/components/edit-work-item-dialog";
import { GateRedoDialog } from "@/client/features/work-items/components/gate-redo-dialog";
import { MockupRedoDialog } from "@/client/features/work-items/components/mockup-redo-dialog";
import { RequestChangesDialog } from "@/client/features/work-items/components/request-changes-dialog";
import { WithdrawChangeRequestDialog } from "@/client/features/work-items/components/withdraw-change-request-dialog";
import type { DetailDialogSet } from "@/client/features/work-items/hooks/use-detail-actions";
import {
  mockupRedoTargetOf,
  redoTargetOf,
  type requirementsRedoTargetOf,
} from "@/client/features/work-items/lib/gate-review";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import type { Gate } from "@/shared/gate-review";

// 詳細の画面が開くダイアログ。開閉の状態はこの画面が持つ。画面を移ると、部品ごと外れて閉じる。
export function DetailDialogs({
  item,
  products,
  setups,
  runs,
  gate,
  requirementsRedoTarget,
  prNumber,
  dialogs,
  onConfirmWithdraw,
  focusActions,
}: {
  item: WorkItemDetail;
  products: readonly ProductOption[];
  setups: readonly RepositorySetup[] | null;
  runs: readonly Run[];
  /** 要件か設計の確認を待っている実行。 */
  gate: Gate<Run> | undefined;
  /** 設計の確認から要件をやり直すときの、やり直す先。やり直せないときは undefined。 */
  requirementsRedoTarget: ReturnType<typeof requirementsRedoTargetOf>;
  /** 今の実行の PR の番号。PR がなければ null。 */
  prNumber: number | null;
  dialogs: DetailDialogSet;
  /** 取り消しの確認で「取り消す」を押したときに呼ぶ。 */
  onConfirmWithdraw: () => void;
  /** ダイアログが閉じたときに、今ある状態の操作へフォーカスを移す。 */
  focusActions: () => void;
}) {
  return (
    <>
      <EditWorkItemDialog
        item={item}
        products={products}
        setups={setups}
        dialog={dialogs.edit}
      />
      <GateRedoDialog
        itemId={item.id}
        target={redoTargetOf(gate)}
        answers={dialogs.redoAnswers}
        dialog={dialogs.gateRedo}
      />
      <GateRedoDialog
        itemId={item.id}
        target={requirementsRedoTarget}
        answers={dialogs.redoAnswers}
        dialog={dialogs.requirementsRedo}
      />
      <MockupRedoDialog
        itemId={item.id}
        target={mockupRedoTargetOf(gate)}
        dialog={dialogs.mockupRedo}
      />
      <RequestChangesDialog
        itemId={item.id}
        runs={runs}
        queued={item.changeRequest !== null}
        dialog={dialogs.request}
        focusActions={focusActions}
      />
      <WithdrawChangeRequestDialog
        dialog={dialogs.withdraw}
        onConfirm={onConfirmWithdraw}
        focusActions={focusActions}
      />
      <ClosePullRequestDialog
        mode="retry"
        itemId={item.id}
        prNumber={prNumber}
        dialog={dialogs.closeAndRetry}
        focusActions={focusActions}
      />
      <ClosePullRequestDialog
        mode="cancel"
        itemId={item.id}
        prNumber={prNumber}
        dialog={dialogs.closeAndCancel}
        focusActions={focusActions}
      />
    </>
  );
}
