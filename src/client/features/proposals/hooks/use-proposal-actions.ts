import {
  fetchProposalDraft,
  updateAuditTreatment,
} from "@/client/features/proposals/api/proposals-api";
import {
  type MakingTools,
  type TreatmentActionControl,
  useTreatmentActions,
} from "@/client/features/proposals/hooks/use-treatment-actions";
import { DRAFT_FAILURE_TEXT } from "@/client/features/proposals/lib/proposal-actions";
import { proposalPath } from "@/client/features/proposals/lib/proposal-path";
import { useSeededAddDialog } from "@/client/hooks/use-seeded-add-dialog";
import { focusMainHeading } from "@/client/lib/main-content";
import type { AuditProposalTreatment } from "@/shared/api-types";

/**
 * 提案の詳細の操作を扱う。動きは `useTreatmentActions` である。
 *
 * 「タスクにする」は、設定の行き先が使えるなら、サーバーがすぐにタスクを作る。
 * 使えないなら、案から作った下書きで、追加のダイアログを開く。サーバーが作らなかったとき(行き先が、画面を読んだ後に消えた)も、同じである。
 *
 * @param input `number` は案の番号。`treatment` は今の扱い。`makesAtOnce` は、設定の行き先が使えるか。
 */
export function useProposalActions(input: {
  readonly number: number;
  readonly treatment: AuditProposalTreatment;
  readonly makesAtOnce: boolean;
}): TreatmentActionControl {
  const { number, treatment, makesAtOnce } = input;
  const { openWith } = useSeededAddDialog();
  const open = async ({ leave, failed }: MakingTools) => {
    const draft = await fetchProposalDraft(number);
    if (!draft.ok) return failed(DRAFT_FAILURE_TEXT);
    openWith({
      title: draft.title,
      description: draft.description,
      auditProposal: number,
      returnFocus: focusMainHeading,
      onAdded: leave,
    });
  };
  return useTreatmentActions(
    {
      noun: "提案",
      number,
      path: proposalPath(number),
      treatment,
      update: updateAuditTreatment,
    },
    { first: !makesAtOnce, open },
  );
}
