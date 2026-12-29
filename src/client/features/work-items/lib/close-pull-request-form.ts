import type { CloseAndRetryResult } from "@/client/features/work-items/api/work-items-api";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import {
  CLOSE_AND_CANCEL_TEXTS,
  CLOSE_AND_RETRY_TEXTS,
  CLOSE_PULL_REQUEST_TEXTS,
  type CloseAndRetryConflict,
} from "@/shared/action-conflict-text";

/** PR を閉じてやり直すダイアログと、PR を閉じて中止にするダイアログの、「閉じる理由」の見出し。 */
export const CLOSE_REASON_LABEL = "閉じる理由";

/**
 * PR を閉じるダイアログの種類。
 *
 * - `retry`: 閉じてから、最初からやり直す
 * - `cancel`: 閉じてから、タスクを中止にする
 */
export type ClosePullRequestMode = "retry" | "cancel";

/**
 * PR を閉じる確認のダイアログの、見出しと説明と、実行のボタンの名前。
 *
 * @param mode ダイアログの種類。
 * @param prNumber 閉じる PR の番号。今の実行に PR の番号がなければ null で、説明は「この PR」と書く。
 * @returns 見出しと説明と、実行のボタンの名前。
 */
export function closePullRequestText(
  mode: ClosePullRequestMode,
  prNumber: number | null,
): {
  readonly title: string;
  readonly description: string;
  readonly submitLabel: string;
} {
  const pullRequest = prNumber === null ? "この PR" : `PR #${prNumber}`;
  switch (mode) {
    case "retry":
      return {
        title: "PR を閉じてやり直しますか",
        description: `${pullRequest} を閉じ、新しいブランチで最初から作り直します。閉じた PR とブランチは GitHub に残ります。`,
        submitLabel: "閉じてやり直す",
      };
    case "cancel":
      return {
        title: "PR を閉じて中止しますか",
        description: `${pullRequest} を閉じ、タスクを中止にします。閉じた PR とブランチは GitHub に残ります。`,
        submitLabel: "閉じて中止する",
      };
  }
}

/**
 * PR を閉じる操作の失敗を、画面での扱いに直す。
 *
 * - `inline`: ダイアログを開いたまま、保存の操作の近くに文を出す
 * - `toast`: ダイアログでできることがもうない。ダイアログは閉じ、エラーのトーストで知らせる
 *
 * `toast` になるのは、PR を閉じた後に止まったとき(タスクが中止になったが、やり直しが続かなかった。タスクをまだ終えられなかった)と、
 * 確かめた PR が今の PR と違うときである。違うときは、ダイアログの PR の番号が古いので、閉じて読み直し、押し直してもらう。
 * やり直しが続かないのは、やり直す操作だけである。
 *
 * `reload` は、読み直して今の状態を出してから、知らせるか。
 * タスクがないときと、今の状態ではできなかったとき(PR が閉じているかマージされている、確認待ちでなくなった)は、画面が古い。
 * PR を閉じた後に止まったときも、タスクが動いているので、読み直す。
 * GitHub が PR を閉じさせなかったときと、閉じたか分からないときと、通信とサーバーの失敗は、何も変わらないか、変わったか分からないので、読み直さない。
 *
 * @param mode ダイアログの種類。文の中の操作の名前が替わる。
 * @param failure PR を閉じた結果のうち、失敗のもの。
 */
export function closePullRequestFailureOf(
  mode: ClosePullRequestMode,
  failure: Exclude<CloseAndRetryResult, { readonly ok: true }>,
): {
  readonly place: "inline" | "toast";
  readonly message: string;
  readonly reload: boolean;
} {
  switch (failure.reason) {
    case "conflict":
      return conflictFailureOf(mode, failure.conflict);
    case "not_found":
      return {
        place: "inline",
        message: "このタスクは見つかりません。",
        reload: true,
      };
    case "close_failed":
      return {
        place: "inline",
        message: CLOSE_PULL_REQUEST_TEXTS.closeFailed,
        reload: false,
      };
    case "close_unconfirmed":
      return {
        place: "inline",
        message: `${CLOSE_PULL_REQUEST_TEXTS.closeUnconfirmed}${CLOSE_PULL_REQUEST_TEXTS.closeUnconfirmedNext}`,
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
// やり直しが続かなかったこと(`closed_not_retryable`)は、やり直す操作だけが受ける。
function conflictFailureOf(
  mode: ClosePullRequestMode,
  conflict: CloseAndRetryConflict,
) {
  switch (conflict) {
    case "closed_not_retryable":
      return {
        place: "toast",
        message: `${CLOSE_AND_RETRY_TEXTS.closed}「やり直す」でもう一度試してください。`,
        reload: true,
      } as const;
    case "closed_not_finished":
      return {
        place: "toast",
        message: `${CLOSE_PULL_REQUEST_TEXTS.closedNotFinished}${CLOSE_PULL_REQUEST_TEXTS.closedNotFinishedNext}`,
        reload: true,
      } as const;
    case "pr_changed":
      return {
        place: "toast",
        message: `${CLOSE_PULL_REQUEST_TEXTS.prChanged}何も閉じていません。「${mode === "retry" ? "やり直す" : "中止"}」を押し直して今の PR を確かめてください。`,
        reload: true,
      } as const;
    case "factory_held":
      return {
        place: "inline",
        message: `${CLOSE_PULL_REQUEST_TEXTS.factoryHeld}${CLOSE_PULL_REQUEST_TEXTS.factoryHeldNext}`,
        reload: false,
      } as const;
    case "refused":
      return {
        place: "inline",
        message:
          mode === "retry"
            ? CLOSE_AND_RETRY_TEXTS.refused
            : CLOSE_AND_CANCEL_TEXTS.refused,
        reload: true,
      } as const;
  }
}
