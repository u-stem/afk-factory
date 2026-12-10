import type { RequestConflictResolutionResult } from "@/client/features/work-items/api/work-items-api";
import { resolutionConflictText } from "@/shared/action-conflict-text";

// 通信やサーバーの失敗の文。もう一度押せば通りうるので、読み直さない。
const TRY_AGAIN_MESSAGE =
  "衝突の解消を頼めませんでした。もう一度お試しください。";

/**
 * 衝突の解消を頼む操作に失敗したときの扱いを決める。
 *
 * 項目がないときと、今の状態では頼めないときは、読み直して今の状態を出してから知らせる。
 * 文は、`afkctl` と同じ文である(`shared/action-conflict-text`)。
 * 項目がないときは、「今、頼めません」と言う。読み直した画面が、見つからないことを伝える。
 * 衝突がもうなければ、読み直した画面から知らせが消えるので、文はその理由を伝える。
 *
 * @param failure 失敗した結果。
 * @returns 読み直すかと、エラーのトーストの文。
 */
export function conflictResolutionFailureOf(
  failure: Exclude<RequestConflictResolutionResult, { readonly ok: true }>,
): { readonly reload: boolean; readonly message: string } {
  switch (failure.reason) {
    case "conflict":
      return {
        reload: true,
        message: resolutionConflictText(failure.conflict),
      };
    case "not_found":
      return { reload: true, message: resolutionConflictText(undefined) };
    case "network":
    case "server":
      return { reload: false, message: TRY_AGAIN_MESSAGE };
  }
}
