import type { RequestConflictResolutionResult } from "@/client/features/work-items/api/work-items-api";
import { resolutionConflictText } from "@/shared/action-conflict-text";

// 通信やサーバーの失敗の文。もう一度頼めば通りうるので、読み直さない。
const TRY_AGAIN_MESSAGE =
  "衝突の解消を依頼できませんでした。もう一度試してください。";

/**
 * 衝突の解消を頼む操作に失敗したときの扱いを決める。
 *
 * タスクがないときと、今の状態では頼めないときは、読み直して今の状態を出してから知らせる。
 * 文は、`afkctl` と同じ文である(`shared/action-conflict-text`)。
 * タスクがないときは、「いま頼めません」と言う。読み直した画面が、見つからないことを伝える。
 * 衝突がもうなければ、読み直した画面から知らせが消えるので、文はその理由を伝える。
 * 通信かサーバーの失敗は、すぐ頼み直せるので、トーストに「もう一度試す」を置く(`retry`)。ほかは、頼み直しても同じ理由で断られる。
 *
 * @param failure 失敗した結果。
 * @returns 読み直すか、エラーのトーストの文、「もう一度試す」を置くか。
 */
export function conflictResolutionFailureOf(
  failure: Exclude<RequestConflictResolutionResult, { readonly ok: true }>,
): {
  readonly reload: boolean;
  readonly message: string;
  readonly retry: boolean;
} {
  switch (failure.reason) {
    case "conflict":
      return {
        reload: true,
        message: resolutionConflictText(failure.conflict),
        retry: false,
      };
    case "not_found":
      return {
        reload: true,
        message: resolutionConflictText(undefined),
        retry: false,
      };
    case "network":
    case "server":
      return { reload: false, message: TRY_AGAIN_MESSAGE, retry: true };
  }
}
