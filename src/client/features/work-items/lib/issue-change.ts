import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { requestAvailabilityOf } from "@/client/features/work-items/lib/item-actions";
import { locksQuestion } from "@/client/features/work-items/lib/question-lock";
import type { WorkItemKind } from "@/shared/api-types";
import type { IssueChangeTakeIn } from "@/shared/issue-change-text";

/**
 * 元の Issue の変化を、タスクに取り込む方法を決める。
 *
 * - 結果が出た調査は、説明を変えられない(`locksQuestion`)。やり直してから、説明を編集する
 * - 確認待ちの PR のタスクで、修正依頼を出せるときは、「修正依頼・質問」で伝える。説明を編集しても、PR には届かない
 * - ほかは、説明を編集する
 *
 * @param item タスクの状態と種別、並んでいる修正依頼(なければ null)。
 * @returns 取り込み方。`redo` はやり直してから説明を編集、`request` は「修正依頼・質問」、`edit` は説明の編集。
 */
export function issueChangeTakeInOf(item: {
  readonly status: WorkItemStatus;
  readonly kind: WorkItemKind;
  readonly changeRequest: object | null;
}): IssueChangeTakeIn {
  if (locksQuestion(item.kind, item.status)) return "redo";
  if (
    item.status === "in_review" &&
    requestAvailabilityOf(item) !== "unavailable"
  ) {
    return "request";
  }
  return "edit";
}
