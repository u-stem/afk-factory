import type { RequestAuditResult } from "@/client/features/work-items/api/work-items-api";
import { AUDIT_REQUEST_CONFLICT_TEXTS } from "@/shared/action-conflict-text";

// 通信やサーバーの失敗の文。もう一度頼めば通りうるので、読み直さない。
const TRY_AGAIN_MESSAGE =
  "監査を依頼できませんでした。もう一度試してください。";

/**
 * 「監査する」に失敗したときの扱いを決める。
 *
 * タスクがないときと、今の状態では頼めないときは、読み直して今の状態を出してから知らせる。
 * 文は、`afkctl` と同じ文である(`shared/action-conflict-text`)。
 * タスクがないときは、「いま監査できません」と言う。読み直した画面が、見つからないことを伝える。
 * 通信かサーバーの失敗は、何も変わっていないので、読み直さない。
 *
 * @param failure 失敗した結果。
 * @returns 読み直すかと、エラーのトーストの文。
 */
export function auditRequestFailureOf(
  failure: Exclude<RequestAuditResult, { readonly ok: true }>,
): { readonly reload: boolean; readonly message: string } {
  switch (failure.reason) {
    case "conflict":
      return {
        reload: true,
        message: AUDIT_REQUEST_CONFLICT_TEXTS[failure.conflict],
      };
    case "not_found":
      return {
        reload: true,
        message: AUDIT_REQUEST_CONFLICT_TEXTS.not_auditable,
      };
    case "network":
    case "server":
      return { reload: false, message: TRY_AGAIN_MESSAGE };
  }
}
