import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";

/**
 * 作業項目の、タイトルと説明が、今は変えられないかを答える。
 *
 * 分け方は、サーバーの `locksQuestion`(src/server/domain/work-item.ts)と揃える。
 * - 調査は、結果を出した後(確認待ちと完了)は、問いと結果が食い違わないよう変えられない
 * - レビューは、いつも変えられない。タイトルは、ファクトリーが決めた文で、説明は持たない
 *
 * @param kind 作業項目の種別。
 * @param status 作業項目の状態。
 */
export function locksQuestion(kind: string, status: WorkItemStatus): boolean {
  if (kind === "review") return true;
  return (
    kind === "investigation" && (status === "reported" || status === "done")
  );
}

/**
 * タイトルと説明を変えられないときに、欄の下に添える文を返す。
 *
 * @param kind 変えられない(`locksQuestion`)と分かっている項目の種別。
 * @returns レビューの項目なら、ファクトリーが決めることを伝える文。ほかは、結果が出たことを伝える文。
 */
export function questionLockedNote(kind: string): string {
  return kind === "review"
    ? "レビューの項目のタイトルは、ファクトリーが決めるので、変えられません。"
    : "調査の結果が出たので、タイトルと説明を変えられません。";
}
