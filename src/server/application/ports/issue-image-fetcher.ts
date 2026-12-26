import type {
  ImageFailureReason,
  WorkItemImageContent,
} from "@/server/domain/work-item-image";

/** 画像1枚を取った結果。取れた画像は、形式と大きさの決まりに合うと確かめてある。 */
export type FetchedIssueImage =
  | { readonly ok: true; readonly image: WorkItemImageContent }
  | {
      readonly ok: false;
      readonly reason: Extract<
        ImageFailureReason,
        "unsupported_type" | "too_large" | "fetch_failed"
      >;
    };

/** GitHub に添付された画像を取る。 */
export interface IssueImageFetcher {
  /**
   * 画像を1枚取る。投げない。
   *
   * 住所には期限のある鍵が付きうるので、失敗しても、住所とエラーの文は返さない。
   *
   * @param address 画像の住所。`isAttachedImageUrl` が偽の住所には、つながずに `fetch_failed` を返す。
   */
  fetch(address: string): Promise<FetchedIssueImage>;
}
