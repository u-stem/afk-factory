import type { ProductRepository } from "@/server/application/ports/product-repository";

type RemoveRepositoryResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type RemoveRepository = (
  productId: string,
  repositoryId: string,
) => RemoveRepositoryResult;

/**
 * プロダクトから、リポジトリを外すユースケースを作る。
 *
 * 論理削除はせず、行を消す。作業項目は、リポジトリを ID ではなく正式な表記で指すため。
 *
 * @param deps 保存先。
 * @returns 外したら成功を、プロダクトかリポジトリがなければ `not_found` を返す関数。
 */
export function createRemoveRepository(deps: {
  readonly repository: ProductRepository;
}): RemoveRepository {
  return (productId, repositoryId) =>
    deps.repository.removeRepository(productId, repositoryId)
      ? { ok: true }
      : { ok: false, reason: "not_found" };
}
