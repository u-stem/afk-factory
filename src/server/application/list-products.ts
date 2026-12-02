import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ProductSummary } from "@/server/domain/product";

export type ListProducts = () => ProductSummary[];

/**
 * プロダクトの一覧を返すユースケースを作る。
 *
 * @param deps 保存先。
 * @returns 生きているプロダクトを、作った順に返す関数。
 */
export function createListProducts(deps: {
  readonly repository: ProductRepository;
}): ListProducts {
  return () => deps.repository.list();
}
