import type { CloseAndRetryResult } from "@/client/features/work-items/api/work-items-api";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import {
  CLOSE_AND_RETRY_TEXTS,
  type CloseAndRetryConflict,
} from "@/shared/action-conflict-text";

/** PR を閉じてやり直すダイアログの、「閉じる理由」の見出し。 */
export const CLOSE_REASON_LABEL = "閉じる理由";

/**
 * PR を閉じてやり直す確認のダイアログの、見出しと説明。
 *
 * @param prNumber 閉じる PR の番号。今の実行に PR の番号がなければ null で、説明は「この PR」と書く。
 * @returns 見出しと説明。
 */
export function closeAndRetryText(prNumber: number | null): {
  readonly title: string;
  readonly description: string;
} {
  return {
    title: "PR を閉じてやり直しますか",
    description: `${prNumber === null ? "この PR" : `PR #${prNumber}`} を閉じ、新しいブランチで最初から作り直します。閉じた PR とブランチは、GitHub に残ります。`,
  };
}

/**
 * PR を閉じてやり直す操作の失敗を、画面での扱いに直す。
 *
 * - `inline`: ダイアログを開いたまま、保存の操作の近くに文を出す
 * - `toast`: ダイアログでできることがもうない。ダイアログは閉じ、エラーのトーストで知らせる
 *
 * `toast` になるのは、PR を閉じた後に止まったとき(項目が中止になったが、やり直しが続かなかった。項目をまだ終えられなかった)と、
 * 確かめた PR が今の PR と違うときである。違うときは、ダイアログの PR の番号が古いので、閉じて読み直し、押し直してもらう。
 *
 * `reload` は、読み直して今の状態を出してから、知らせるか。
 * 項目がないときと、今の状態ではできなかったとき(PR が閉じているかマージされている、確認待ちでなくなった)は、画面が古い。
 * PR を閉じた後に止まったときも、項目が動いているので、読み直す。
 * GitHub が PR を閉じさせなかったときと、閉じたか分からないときと、通信とサーバーの失敗は、何も変わらないか、変わったか分からないので、読み直さない。
 *
 * @param failure PR を閉じてやり直した結果のうち、失敗のもの。
 */
export function closeAndRetryFailureOf(
  failure: Exclude<CloseAndRetryResult, { readonly ok: true }>,
): {
  readonly place: "inline" | "toast";
  readonly message: string;
  readonly reload: boolean;
} {
  switch (failure.reason) {
    case "conflict":
      return conflictFailureOf(failure.conflict);
    case "not_found":
      return {
        place: "inline",
        message: "この項目は見つかりません。",
        reload: true,
      };
    case "close_failed":
      return {
        place: "inline",
        message: CLOSE_AND_RETRY_TEXTS.closeFailed,
        reload: false,
      };
    case "close_unconfirmed":
      return {
        place: "inline",
        message: `${CLOSE_AND_RETRY_TEXTS.closeUnconfirmed}${CLOSE_AND_RETRY_TEXTS.closeUnconfirmedNext}`,
        reload: false,
      };
    case "network":
    case "server":
      return {
        place: "inline",
        message: connectionFailureMessage(failure.reason),
        reload: false,
      };
  }
}

// 409 の断られ方ごとの扱い。
function conflictFailureOf(conflict: CloseAndRetryConflict) {
  switch (conflict) {
    case "closed_not_retryable":
      return {
        place: "toast",
        message: `${CLOSE_AND_RETRY_TEXTS.closed}「やり直す」で、もう一度お試しください。`,
        reload: true,
      } as const;
    case "closed_not_finished":
      return {
        place: "toast",
        message: `${CLOSE_AND_RETRY_TEXTS.closedNotFinished}${CLOSE_AND_RETRY_TEXTS.closedNotFinishedNext}`,
        reload: true,
      } as const;
    case "pr_changed":
      return {
        place: "toast",
        message: `${CLOSE_AND_RETRY_TEXTS.prChanged}何も閉じていません。「やり直す」を押し直して、今の PR を確かめてください。`,
        reload: true,
      } as const;
    case "refused":
      return {
        place: "inline",
        message: CLOSE_AND_RETRY_TEXTS.refused,
        reload: true,
      } as const;
  }
}
