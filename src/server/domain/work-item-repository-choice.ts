import type { FieldError } from "@/server/domain/validation";

/**
 * 作業項目を進めるリポジトリを決める。
 *
 * 選んだリポジトリがプロダクトに今あれば、それを使う。選んだリポジトリがもうなければ、決まらない(選び直すまで着手しない)。
 * ほかのリポジトリへ黙って移さないため。外すときは、選ばずに使っていた項目にも、外したリポジトリの名前を残す(`judgeRepositoryRemoval`)。
 * 選んでいなければ、プロダクトのリポジトリがちょうど1つのとき、それを使う。
 *
 * @param chosen 利用者が選んだリポジトリの正式な表記。選んでいなければ null。
 * @param productRepositories 生きているプロダクトのリポジトリの正式な表記。プロダクトが未定か、消えていれば undefined。
 * @returns 使うリポジトリの正式な表記。決まらなければ null。
 */
export function effectiveRepository(
  chosen: string | null,
  productRepositories: readonly string[] | undefined,
): string | null {
  if (productRepositories === undefined) return null;
  if (chosen !== null) {
    return productRepositories.includes(chosen) ? chosen : null;
  }
  // `noUncheckedIndexedAccess` で要素が undefined になりうるので、長さと合わせて確かめる。
  const [only] = productRepositories;
  return productRepositories.length === 1 && only !== undefined ? only : null;
}

/**
 * 選ぶリポジトリが、決まりに合うかを確かめる。
 *
 * 選べるのは、送ったあとのプロダクトに今あるリポジトリだけ。null(選ばない)と、送らなかった値は確かめない。
 *
 * @param repository 送られたリポジトリの正式な表記。
 * @param productRepositories 送ったあとのプロダクトのリポジトリの正式な表記。プロダクトが未定か、消えていれば undefined。
 * @returns 合わなければ理由。合えば空。
 */
export function repositoryErrors(
  repository: string | null | undefined,
  productRepositories: readonly string[] | undefined,
): FieldError[] {
  if (typeof repository !== "string") return [];
  return productRepositories?.includes(repository) === true
    ? []
    : [{ field: "repository", code: "invalid_value" }];
}
