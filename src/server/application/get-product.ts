import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { Product } from "@/server/domain/product";

export type GetProduct = (id: string) => Product | undefined;

/**
 * プロダクトを1件返すユースケースを作る。
 *
 * @param deps 保存先。
 * @returns 生きているプロダクトを、リポジトリと一緒に返す関数。なければ undefined を返す。
 */
export function createGetProduct(deps: {
  readonly repository: ProductRepository;
}): GetProduct {
  return (id) => deps.repository.findById(id);
}
