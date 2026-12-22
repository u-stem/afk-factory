/**
 * ファクトリーが自分の名前で名乗る、名前とメールアドレス。
 *
 * 次の2つに使う。
 * - コミットの共著者の行(`commit-signature.ts` の `COMMIT_TRAILER`)
 * - 衝突の解消の作業の起点のコミット(M0。push しない)の作者とコミッター
 *
 * M0 は、利用者の git の設定を読まない。同じ入力から、利用者によらず同じ SHA にするため。
 * メールアドレスの `.invalid` は、RFC 2606 が予約した、実在しない名前である。ほかのアカウントのものに見えない。
 */
export const FACTORY_IDENTITY = {
  name: "afk-factory",
  email: "noreply@afk-factory.invalid",
} as const;
