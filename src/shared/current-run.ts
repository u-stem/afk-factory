import type { WorkItemStatus } from "@/shared/api-types";

/**
 * タスクの今の実行を選ぶ。画面の詳細の右の欄と、`afktory show` が、同じ実行を今の実行とする。
 *
 * 着手待ちに戻したタスク(やり直したタスク)は、前の実行を今の実行として出さない。前の実行は履歴に残る。
 *
 * @param status タスクの状態。
 * @param runs タスクの実行。新しい順。
 * @returns 一番新しい実行。着手待ちか、実行がなければ undefined。
 */
export function currentRunOf<R>(
  status: WorkItemStatus,
  runs: readonly R[],
): R | undefined {
  return status === "todo" ? undefined : runs[0];
}
