import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";

/** 種別の既定。 */
export const DEFAULT_KIND: WorkItemKind = "feature";

/** 追加のダイアログの入力。そのまま追加の API の本文になる。 */
export type AddFormValues = WorkItemFormValues;

/**
 * 空の入力を作る。種別は `DEFAULT_KIND` にする。
 *
 * @returns 空の入力。
 */
export function createEmptyForm(): AddFormValues {
  return { title: "", kind: DEFAULT_KIND, description: "" };
}

/**
 * まだ何も書いていないかを判定する。種別は見ない。
 *
 * @param values 調べる入力。
 */
export function isBlankForm(values: AddFormValues): boolean {
  return values.title === "" && values.description === "";
}

/**
 * 追加できたことを伝える文。ダイアログの知らせと、トーストの両方が使う。
 *
 * @param title 追加した項目のタイトル。前後の空白は呼び出し側で落とす。
 */
export function addedMessage(title: string): string {
  return `「${title}」を追加しました`;
}
