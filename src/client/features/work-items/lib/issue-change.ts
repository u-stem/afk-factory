import type {
  ItemActionFailure,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { requestAvailabilityOf } from "@/client/features/work-items/lib/item-actions";
import { locksQuestion } from "@/client/features/work-items/lib/question-lock";
import type { WorkItemKind } from "@/shared/api-types";
import type { IssueChangeTakeIn } from "@/shared/issue-change-text";

/**
 * 元の Issue の変化を、作業項目に取り込む方法を決める。
 *
 * - 結果が出た調査は、説明を変えられない(`locksQuestion`)。やり直してから、説明を編集する
 * - 確認待ちの PR の項目で、修正依頼を出せるときは、「修正依頼・質問」で伝える。説明を編集しても、PR には届かない
 * - ほかは、説明を編集する
 *
 * @param item 項目の状態と種別、並んでいる修正依頼(なければ null)。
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

/**
 * 確認済みにする操作に失敗したときの扱いを決める。元の Issue の変更と、マージの後の問題の、どちらの操作も使う。
 *
 * 項目がないときは、読み直して今の状態を出してから知らせる。
 * 通信かサーバーの失敗は、押し直せば通りうるので、読み直さない。
 * 今の状態ではできない(`conflict`)ことは、この操作にはない。ほかと同じ文で扱う。
 *
 * @param reason 失敗の理由。
 * @returns 読み直すかと、エラーのトーストの文。
 */
export function issueChangeAckFailureOf(reason: ItemActionFailure): {
  readonly reload: boolean;
  readonly message: string;
} {
  return reason === "not_found"
    ? {
        reload: true,
        message: "確認済みにできませんでした。項目が見つかりません。",
      }
    : {
        reload: false,
        message: "確認済みにできませんでした。もう一度お試しください。",
      };
}
