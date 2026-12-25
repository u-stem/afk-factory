import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import { scheduledCheckAttentionText } from "@/client/features/products/lib/scheduled-check-form";
import type { ScheduledCheckTarget } from "@/client/lib/scheduled-checks-path";

/** 定期の確認の画面の、行のまとまり。どれも、サーバーが返した順(プロダクト、リポジトリ、ファイルの順)のまま並べる。 */
export type ScheduledCheckGroups = {
  /** 人が動かないと、流れないか、結果を出せない確認。 */
  readonly attention: readonly ProductScheduledCheckRow[];
  /** ほかの確認。 */
  readonly others: readonly ProductScheduledCheckRow[];
  /** 登録を読めておらず、流し方も決めていないリポジトリ。 */
  readonly unread: readonly ProductScheduledCheckRow[];
};

/**
 * 行を、まとまりに分ける。
 *
 * @param rows すべてのプロダクトの行。
 */
export function groupScheduledChecks(
  rows: readonly ProductScheduledCheckRow[],
): ScheduledCheckGroups {
  const named = rows.filter(({ name }) => name !== null);
  return {
    attention: named.filter((row) => scheduledCheckAttentionText(row) !== null),
    others: named.filter((row) => scheduledCheckAttentionText(row) === null),
    unread: rows.filter(({ name }) => name === null),
  };
}

/**
 * 「定期の確認はまだありません」と言ってよいか。どのリポジトリのファイルも読めて、登録も流し方もないときだけ、言ってよい。
 *
 * 読めないか、まだ読んでいないリポジトリは、行を持つ。読み直しに失敗したときも、登録が増えたかが分からないので、言わない。
 *
 * @param rows すべてのプロダクトの行。
 * @param failed 設定のファイルを読み直せなかったプロダクトがあるか。
 */
export function hasNoScheduledChecks(
  rows: readonly ProductScheduledCheckRow[],
  failed: boolean,
): boolean {
  return rows.length === 0 && !failed;
}

/**
 * URL が指す確認の行を探す。
 *
 * @param rows すべてのプロダクトの行。
 * @param target 指す確認。
 * @returns 行。もうなければ undefined。
 */
export function findScheduledCheck(
  rows: readonly ProductScheduledCheckRow[],
  target: ScheduledCheckTarget,
): ProductScheduledCheckRow | undefined {
  return rows.find(
    ({ product, repository, name }) =>
      product.id === target.productId &&
      repository.fullName === target.repository &&
      name === target.name,
  );
}
