import { APP_NAME } from "@/server/domain/app-name";

/**
 * ファクトリーが自分の名前で名乗る、名前とメールアドレス。
 *
 * 次の2つに使う。
 * - コミットの共著者の行(`commit-signature.ts` の `COMMIT_TRAILER`)
 * - 衝突の解消の作業の起点のコミット(M0。push しない)の作者とコミッター
 *
 * M0 は、利用者の git の設定を読まない。同じ入力から、利用者によらず同じ SHA にするため。
 * メールアドレスは、GitHub の `afktory` のアカウントの、公開用のアドレスである。GitHub が、共著者としてこのアカウントを出す。
 */
export const FACTORY_IDENTITY = {
  name: APP_NAME,
  email: "375400908+afktory@users.noreply.github.com",
} as const;
