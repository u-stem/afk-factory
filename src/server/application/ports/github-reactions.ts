/**
 * リアクションをつけた結果。
 *
 * - `rejected`: GitHub か gh が、確かに断った。何もつかなかった
 * - `rate_limited`: GitHub の回数の上限に当たった。何もつかなかった
 * - `unknown`: つけられたか分からない。時間切れ、出力が大きすぎた、答えが読めない、GitHub の側の障害など
 *
 * どの結果でも、呼ぶ側は試し直さない。
 */
export type ReactAnswer =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly outcome: "rejected" | "rate_limited" | "unknown";
    };

/**
 * GitHub のコメントに、リアクションをつける。コメントを書く `GithubReplies` とは分けた、書く側の ports である。
 *
 * 認証は外の道具(`gh`)に任せる。例外は投げず、結果を返す。
 * 宛先の ID は、GitHub のノードの ID の形だけを通す。形が違えば、GitHub を呼ばずに `rejected` を返す。
 */
export interface GithubReactions {
  /**
   * コメントに、目(`EYES`)のリアクションをつける。
   *
   * 会話のコメント、レビューのコメント、レビューの本文の、どれにもつけられる。
   *
   * @param input `subjectId` は、コメントの ID(GraphQL のノードの ID)。
   */
  addEyes(input: { readonly subjectId: string }): Promise<ReactAnswer>;
}
