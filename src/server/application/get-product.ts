import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  preparationBehind,
  type RepositoryBlocker,
  repositoryBlocker,
} from "@/server/application/repository-blocker";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import {
  type CiExposureView,
  ciExposureView,
} from "@/server/domain/ci-exposure";
import type { Product } from "@/server/domain/product";
import {
  type PreparationView,
  preparationView,
} from "@/server/domain/repository-preparation";

/** 1件のプロダクト。登録したリポジトリごとに、CI の状態(`ci`)とリポジトリの準備の表示(`preparation`)と、使えない理由(`blocker`)を持つ。 */
export type ProductDetail = Omit<Product, "repositories"> & {
  readonly repositories: readonly (Product["repositories"][number] & {
    readonly ci: CiExposureView;
    /** リポジトリの準備の表示の値。出すものがなければ null。 */
    readonly preparation: PreparationView | null;
    /** リポジトリを使う作業項目のすべてを着手できなくしている理由。なければ null。 */
    readonly blocker: RepositoryBlocker | null;
  })[];
};

export type GetProduct = (id: string) => ProductDetail | undefined;

/**
 * プロダクトを1件返すユースケースを作る。
 *
 * 各リポジトリに、記録した CI の状態と、最新のリポジトリの準備の試みの表示と、使えない理由を添える。
 * 試みがないか済みの後に設定のファイルがないと分かっていれば、それもリポジトリの準備の表示にする。記録のないリポジトリは、まだ調べていないものとして返す。
 * 使えない理由は、新しく GitHub に問い合わせず、保存した最後の確かめの結果と、設定のファイルの確かめの記憶から決める(`repositoryBlocker`)。
 * 同じことを言うリポジトリの準備の表示は隠す(`preparationBehind`)。
 *
 * @param deps プロダクトの保存先と、CI の記録とリポジトリの準備の試みの保存先、設定のファイルの確かめの記憶。
 * @returns 生きているプロダクトを、リポジトリと一緒に返す関数。なければ undefined を返す。
 */
export function createGetProduct(deps: {
  readonly repository: Pick<
    ProductRepository,
    "findById" | "listRepositoryChecks"
  >;
  readonly ciRecords: Pick<CiExposureRecords, "listByProduct">;
  readonly preparations: Pick<PreparationRecords, "latest">;
  readonly configs: Pick<RepositoryConfigs, "last">;
}): GetProduct {
  return (id) => {
    const product = deps.repository.findById(id);
    if (product === undefined) return undefined;
    const records = deps.ciRecords.listByProduct(id);
    const checks = deps.repository.listRepositoryChecks(id);
    return {
      ...product,
      repositories: product.repositories.map((repository) => {
        const record = records.get(repository.id);
        const config = deps.configs.last(repository.fullName)?.read;
        const blocker = repositoryBlocker({
          check: checks.get(repository.id) ?? null,
          config,
        });
        return {
          ...repository,
          ci: ciExposureView(record?.check ?? null, record?.acceptance ?? null),
          preparation: preparationBehind(
            blocker,
            preparationView(
              deps.preparations.latest(repository),
              config?.kind === "missing",
            ),
          ),
          blocker,
        };
      }),
    };
  };
}
