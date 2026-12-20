/** GitHub に書いたコメント。 */
export type WrittenComment = {
  /** コメントの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
  /** コメントの URL。GitHub が返した文字列なので、記録に残す前に確かめる(`trustedCommentUrl`)。 */
  readonly url: string;
};

/**
 * コメントを書いた結果。
 *
 * - `rejected`: GitHub か gh が、確かに断った。何も書かれていない。試し直してよい
 * - `rate_limited`: GitHub の回数の上限に当たった。何も書かれていない。試す回数には数えず、間を空けて試し直す
 * - `unknown`: 書かれたか分からない。時間切れ、出力が大きすぎた、答えが読めない、GitHub の側の障害など。試し直してはいけない
 */
export type WriteAnswer =
  | { readonly ok: true; readonly comment: WrittenComment }
  | {
      readonly ok: false;
      readonly outcome: "rejected" | "rate_limited" | "unknown";
    };

/**
 * スレッドを解決した結果。
 *
 * - `gone`: スレッドが、GitHub から消えている(宛先がない)。何も書かれていない
 * - `rejected`: GitHub か gh が、確かに断った
 * - `rate_limited`: GitHub の回数の上限に当たった。何も書かれていない
 * - `unknown`: 解決できたか分からない。時間切れ、出力が大きすぎた、答えが読めない、GitHub の側の障害など。解決は、重ねても何も変わらないので、試し直してよい
 */
export type ResolveAnswer =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly outcome: "gone" | "rejected" | "rate_limited" | "unknown";
    };

/**
 * GitHub にコメントを書き、レビューのスレッドを解決する。読むだけの `GithubComments` とは分けた、書く側の ports である。
 *
 * 認証は外の道具(`gh`)に任せる。どの書き込みも例外は投げず、結果を返す。
 * 本文は、呼ぶ側が、枠と決まりを通したものを渡す。この ports は、本文を直さない。
 * 宛先の ID は、GitHub のノードの ID の形だけを通す。形が違えば、GitHub を呼ばずに `rejected` を返す。
 */
export interface GithubReplies {
  /**
   * レビューのスレッドに、返信を書く。スレッドは解決しない。
   *
   * @param input `threadId` は、スレッドの ID(GraphQL のノードの ID)。`body` は、コメントの全文。
   */
  replyToThread(input: {
    readonly threadId: string;
    readonly body: string;
  }): Promise<WriteAnswer>;

  /**
   * レビューのスレッドを解決する。解決済みのスレッドを解決しても、何も変わらない。
   *
   * @param input `threadId` は、スレッドの ID(GraphQL のノードの ID)。
   */
  resolveThread(input: { readonly threadId: string }): Promise<ResolveAnswer>;

  /**
   * 送ったレビューの本文を、古いもの(`OUTDATED`)として隠す。隠したレビューを隠しても、何も変わらない。
   *
   * 行のコメントとスレッドは、隠れない。
   *
   * @param input `reviewId` は、レビューの ID(GraphQL のノードの ID)。
   */
  hideReview(input: { readonly reviewId: string }): Promise<ResolveAnswer>;

  /**
   * PR の会話に、コメントを1つ書く。
   *
   * @param input `pullRequestId` は、PR の ID(GraphQL のノードの ID)。`body` は、コメントの全文。
   */
  commentOnPullRequest(input: {
    readonly pullRequestId: string;
    readonly body: string;
  }): Promise<WriteAnswer>;
}
