import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";
import type { FieldError } from "@/server/domain/validation";

/**
 * タスクを進めるリポジトリを決める。
 *
 * 選んだリポジトリがプロダクトに今あれば、それを使う。選んだリポジトリがもうなければ、決まらない(選び直すまで着手しない)。
 * ほかのリポジトリへ黙って移さないため。外すときは、選ばずに使っていたタスクにも、外したリポジトリの名前を残す(`judgeRepositoryRemoval`)。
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

/**
 * レビューのタスクの行き先が、元の PR のリポジトリかを確かめる。
 *
 * レビューのタスクは、元の PR があるリポジトリだけで着手できる。PR の番号は、リポジトリごとに別の PR を指すためである。
 * 行き先のプロダクトが未定なら、まだ決まっていないので確かめない。
 * プロダクトが決まっていて、使うリポジトリ(`effectiveRepository`)が決まらないか、PR のリポジトリと違うときは、リポジトリを `invalid_value` にする。
 * 見分けは、GitHub の ID が両方にあれば ID で、なければ名前で行う(`isSameRepository`)。
 *
 * @param placement 変えた後の行き先。`repositories` は、そのプロダクトの登録したリポジトリ。プロダクトが消えていれば undefined。
 * @param pullRequest 元の PR のリポジトリ。名前と GitHub の ID。
 * @returns 合わなければ理由。合えば空。
 */
export function reviewPlacementErrors(
  placement: {
    readonly productId: string | null;
    readonly repository: string | null;
    readonly repositories: readonly RepositoryOwner[] | undefined;
  },
  pullRequest: RepositoryOwner,
): FieldError[] {
  if (placement.productId === null) return [];
  const used = effectiveRepository(
    placement.repository,
    placement.repositories?.map((repository) => repository.fullName),
  );
  const row = placement.repositories?.find(
    (repository) => repository.fullName === used,
  );
  return row !== undefined && isSameRepository(row, pullRequest)
    ? []
    : [{ field: "repository", code: "invalid_value" }];
}
