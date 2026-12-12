import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import type { CauseChoice } from "@/client/features/work-items/lib/work-item-cause";

/**
 * 作業項目の入力のダイアログの入力。追加と編集で同じ項目を持つ。
 *
 * `causedBy` は、選んだ原因の項目。種別が不具合のときだけ欄に出し、保存に送る(`causeIdToSend`)。
 * 種別を不具合以外にして欄が隠れても、選びは残す。不具合に戻したときに、選び直さなくてよいため。
 */
export type WorkItemFormValues = {
  readonly title: string;
  readonly kind: WorkItemKind;
  readonly description: string;
  readonly causedBy: CauseChoice | null;
};
