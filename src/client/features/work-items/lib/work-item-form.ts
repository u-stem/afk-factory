import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";

/** 作業項目の入力のダイアログの入力。追加と編集で同じ項目を持つ。 */
export type WorkItemFormValues = {
  readonly title: string;
  readonly kind: WorkItemKind;
  readonly description: string;
};
