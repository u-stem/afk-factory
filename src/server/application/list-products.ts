import type {
  ProductListItem,
  ProductRepository,
} from "@/server/application/ports/product-repository";

export type ListProducts = () => ProductListItem[];

/**
 * プロダクトの一覧を返すユースケースを作る。
 *
 * @param deps 保存先。
 * @returns 生きているプロダクトを、リポジトリの正式な表記と一緒に、作った順に返す関数。
 */
export function createListProducts(deps: {
  readonly repository: ProductRepository;
}): ListProducts {
  return () => deps.repository.list();
}
