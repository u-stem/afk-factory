import type {
  RetryFailure,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";

/**
 * 「やり直す」で待機中に戻せる状態か。失敗と中止だけを戻せる。
 *
 * @param status 作業項目の状態。
 */
export function isRetryable(status: WorkItemStatus): boolean {
  return status === "failed" || status === "canceled";
}

/**
 * 「やり直す」に失敗したときの扱いを決める。
 *
 * 項目がない(`not_found`)ときと、状態が変わっていた(`conflict`)ときは、やり直しても戻らないので、読み直して今の状態を出す。
 *
 * @param reason 失敗の理由。
 * @returns 読み直すかと、エラーのトーストの文。
 */
export function retryFailureOf(reason: RetryFailure): {
  readonly reload: boolean;
  readonly message: string;
} {
  return reason === "not_found" || reason === "conflict"
    ? {
        reload: true,
        message: "この項目の状態が変わっていたため、やり直せませんでした。",
      }
    : {
        reload: false,
        message: "やり直せませんでした。もう一度お試しください。",
      };
}
