import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import {
  type CiExposureView,
  ciExposureView,
} from "@/server/domain/ci-exposure";
import type { Product } from "@/server/domain/product";
import {
  latestPreparation,
  type PreparationView,
  preparationView,
} from "@/server/domain/repository-preparation";

/** 1件のプロダクト。登録したリポジトリごとに、CI の状態(`ci`)と準備の表示(`preparation`)を持つ。 */
export type ProductDetail = Omit<Product, "repositories"> & {
  readonly repositories: readonly (Product["repositories"][number] & {
    readonly ci: CiExposureView;
    /** 準備の表示の値。出すものがなければ null。 */
    readonly preparation: PreparationView | null;
  })[];
};

export type GetProduct = (id: string) => ProductDetail | undefined;

/**
 * プロダクトを1件返すユースケースを作る。
 *
 * 各リポジトリに、記録した CI の状態と、最新の準備の試みの表示を添える。済みの後に設定のファイルがないと分かっていれば、それも表示にする。記録のないリポジトリは、まだ調べていないものとして返す。
 *
 * @param deps プロダクトの保存先と、CI の記録と準備の試みの保存先、設定のファイルの確かめの記憶。
 * @returns 生きているプロダクトを、リポジトリと一緒に返す関数。なければ undefined を返す。
 */
export function createGetProduct(deps: {
  readonly repository: Pick<ProductRepository, "findById">;
  readonly ciRecords: Pick<CiExposureRecords, "listByProduct">;
  readonly preparations: Pick<PreparationRecords, "list">;
  readonly configs: Pick<RepositoryConfigs, "last">;
}): GetProduct {
  return (id) => {
    const product = deps.repository.findById(id);
    if (product === undefined) return undefined;
    const records = deps.ciRecords.listByProduct(id);
    const rows = deps.preparations.list();
    return {
      ...product,
      repositories: product.repositories.map((repository) => {
        const record = records.get(repository.id);
        return {
          ...repository,
          ci: ciExposureView(record?.check ?? null, record?.acceptance ?? null),
          preparation: preparationView(
            latestPreparation(repository, rows),
            deps.configs.last(repository.fullName)?.read.kind === "missing",
          ),
        };
      }),
    };
  };
}
