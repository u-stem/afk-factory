import { updateDefectTreatment } from "@/client/features/proposals/api/audit-defects-api";
import {
  type TreatmentActionControl,
  useTreatmentActions,
} from "@/client/features/proposals/hooks/use-treatment-actions";
import { defectPath } from "@/client/features/proposals/lib/proposal-path";
import type { AuditDefectDetail } from "@/shared/api-types";

/**
 * 監査が見つけた不具合の詳細の操作を扱う。動きは `useTreatmentActions` である。
 *
 * 「タスクにする」は、いつもサーバーがすぐに作る。プロダクトとリポジトリが、不具合から決まるため。
 *
 * @param defect 不具合の番号と、今の扱い。
 */
export function useDefectActions({
  number,
  treatment,
}: Pick<AuditDefectDetail, "number" | "treatment">): TreatmentActionControl {
  return useTreatmentActions({
    noun: "不具合",
    number,
    path: defectPath(number),
    treatment,
    update: updateDefectTreatment,
  });
}
