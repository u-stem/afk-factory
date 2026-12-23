import type { WorkItemStatus } from "@/shared/api-types";

/**
 * 項目の今の実行を選ぶ。画面の詳細の右の欄と、`afkctl show` が、同じ実行を今の実行とする。
 *
 * 着手待ちに戻した項目(やり直した項目)は、前の実行を今の実行として出さない。前の実行は履歴に残る。
 *
 * @param status 作業項目の状態。
 * @param runs 作業項目の実行。新しい順。
 * @returns 一番新しい実行。着手待ちか、実行がなければ undefined。
 */
export function currentRunOf<R>(
  status: WorkItemStatus,
  runs: readonly R[],
): R | undefined {
  return status === "todo" ? undefined : runs[0];
}
