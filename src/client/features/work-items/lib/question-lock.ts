import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";

/**
 * タスクの、タイトルと説明が、今は変えられないかを答える。
 *
 * 分け方は、サーバーの `locksQuestion`(src/server/domain/work-item.ts)と揃える。
 * - 調査は、結果を出した後(確認待ちと完了)は、問いと結果が食い違わないよう変えられない
 * - レビューは、いつも変えられない。タイトルは、ファクトリーが決めた文で、説明は持たない
 *
 * @param kind タスクの種別。
 * @param status タスクの状態。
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
 * @param kind 変えられない(`locksQuestion`)と分かっているタスクの種別。
 * @returns レビューのタスクなら、ファクトリーが決めることを伝える文。ほかは、結果が出たことを伝える文。
 */
export function questionLockedNote(kind: string): string {
  return kind === "review"
    ? "レビューのタスクのタイトルはファクトリーが決めるので、変えられません。"
    : "調査の結果が出たのでタイトルと説明を変えられません。";
}
