import type { CloseAndRetryResult } from "@/client/features/work-items/api/work-items-api";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import { CLOSE_AND_RETRY_TEXTS } from "@/shared/action-conflict-text";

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
 * - `toast`: PR は閉じて、項目は中止になっている。ダイアログは閉じ、エラーのトーストで知らせる
 *
 * `reload` は、読み直して今の状態を出してから、知らせるか。
 * 項目がないときと、今の状態ではできなかったとき(PR が閉じているかマージされている、確認待ちでなくなった)は、画面が古い。
 * PR を閉じた後に止まったときも、項目が中止になっているので、読み直す。
 * GitHub が PR を閉じさせなかったときと、通信とサーバーの失敗は、何も変わらないか、変わったか分からないので、読み直さない。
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
      return failure.stoppedAfterClose
        ? {
            place: "toast",
            message: `${CLOSE_AND_RETRY_TEXTS.closed}「やり直す」で、もう一度お試しください。`,
            reload: true,
          }
        : {
            place: "inline",
            message: CLOSE_AND_RETRY_TEXTS.refused,
            reload: true,
          };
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
    case "network":
    case "server":
      return {
        place: "inline",
        message: connectionFailureMessage(failure.reason),
        reload: false,
      };
  }
}
