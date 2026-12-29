import type { RequestRereviewResult } from "@/client/features/work-items/api/work-items-api";
import {
  REREVIEW_CONFLICT_TEXTS,
  REVIEW_POST_READ_FAILED_TEXT,
} from "@/shared/action-conflict-text";

// 通信やサーバーの失敗の文。もう一度頼めば通りうるので、読み直さない。
const TRY_AGAIN_MESSAGE =
  "再レビューを依頼できませんでした。もう一度試してください。";

/**
 * 「もう一度レビューする」に失敗したときの扱いを決める。
 *
 * タスクがないときと、今の状態では頼めないときは、読み直して今の状態を出してから知らせる。文は、`afkctl` と同じである。
 * GitHub で PR を読めなかったときと、通信かサーバーの失敗は、読み直さず、トーストに「もう一度試す」を置く(`retry`)。
 *
 * @param failure 失敗した結果。
 * @returns 読み直すか、エラーのトーストの文、「もう一度試す」を置くか。
 */
export function rereviewFailureOf(
  failure: Exclude<RequestRereviewResult, { readonly ok: true }>,
): {
  readonly reload: boolean;
  readonly message: string;
  readonly retry: boolean;
} {
  switch (failure.reason) {
    case "conflict":
      return {
        reload: true,
        message: REREVIEW_CONFLICT_TEXTS[failure.conflict],
        retry: false,
      };
    case "not_found":
      return {
        reload: true,
        message: REREVIEW_CONFLICT_TEXTS.not_rereviewable,
        retry: false,
      };
    case "read_failed":
      return {
        reload: false,
        message: REVIEW_POST_READ_FAILED_TEXT,
        retry: true,
      };
    case "network":
    case "server":
      return { reload: false, message: TRY_AGAIN_MESSAGE, retry: true };
  }
}
