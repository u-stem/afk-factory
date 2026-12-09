import type { ProductRepository } from "@/server/application/ports/product-repository";

type ClearProductExtensionResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type ClearProductExtension = (
  productId: string,
) => ClearProductExtensionResult;

/**
 * プロダクトの拡張リポジトリを外すユースケースを作る。
 *
 * 結んでいないプロダクトにも成功を返す。外した後の状態が、頼んだとおりになっているため。
 *
 * @param deps 保存先。
 * @returns 外したら成功を、生きているプロダクトがなければ `not_found` を返す関数。
 */
export function createClearProductExtension(deps: {
  readonly repository: Pick<ProductRepository, "clearExtension">;
}): ClearProductExtension {
  return (productId) =>
    deps.repository.clearExtension(productId)
      ? { ok: true }
      : { ok: false, reason: "not_found" };
}
