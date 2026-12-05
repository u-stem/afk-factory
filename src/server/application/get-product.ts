import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  type CiExposureView,
  ciExposureView,
} from "@/server/domain/ci-exposure";
import type { Product } from "@/server/domain/product";

/** 1件のプロダクト。登録したリポジトリごとに、CI の状態(`ci`)を持つ。 */
export type ProductDetail = Omit<Product, "repositories"> & {
  readonly repositories: readonly (Product["repositories"][number] & {
    readonly ci: CiExposureView;
  })[];
};

export type GetProduct = (id: string) => ProductDetail | undefined;

/**
 * プロダクトを1件返すユースケースを作る。
 *
 * 各リポジトリに、記録した CI の状態を添える。記録のないリポジトリは、まだ調べていないものとして返す。
 *
 * @param deps プロダクトの保存先と、CI の記録の保存先。
 * @returns 生きているプロダクトを、リポジトリと一緒に返す関数。なければ undefined を返す。
 */
export function createGetProduct(deps: {
  readonly repository: Pick<ProductRepository, "findById">;
  readonly ciRecords: Pick<CiExposureRecords, "listByProduct">;
}): GetProduct {
  return (id) => {
    const product = deps.repository.findById(id);
    if (product === undefined) return undefined;
    const records = deps.ciRecords.listByProduct(id);
    return {
      ...product,
      repositories: product.repositories.map((repository) => {
        const record = records.get(repository.id);
        return {
          ...repository,
          ci: ciExposureView(record?.check ?? null, record?.acceptance ?? null),
        };
      }),
    };
  };
}
