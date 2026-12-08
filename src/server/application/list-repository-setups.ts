import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import {
  isSameRepository,
  ownerOfRepository,
} from "@/server/domain/repository-identity";
import { isSetupKind } from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/**
 * 設定のファイルの有無。`unknown` は、まだ読んでいないこと(読んだ結果はメモリにだけあるので、サーバーを起こし直すと戻る)。
 */
type ConfigPresence = "unknown" | "missing" | "invalid" | "present";

/** 登録した1つのリポジトリについて、追加のダイアログが種別を絞るのに使う値。 */
type RepositorySetup = {
  readonly productId: string;
  /** 登録した正式な表記。 */
  readonly repository: string;
  readonly config: ConfigPresence;
  /** 同じリポジトリを使う、終わっていない初期設定の項目があるか。 */
  readonly setupInProgress: boolean;
};

export type ListRepositorySetups = () => RepositorySetup[];

/**
 * 登録したリポジトリごとに、設定のファイルの有無と、終わっていない初期設定の項目の有無を返すユースケースを作る。
 *
 * 追加のダイアログが、リポジトリに合う種別だけを選べるようにするための読み取りである。
 * 絞りは案内で、着手の決まりはサーバーが守る(`start-next-work-item.ts`)。
 * 終わっていない項目は、完了と中止以外のすべてで、失敗も含む。失敗した項目は、やり直せるので、同じリポジトリの足し直しを案内しない。
 * 同じリポジトリかは、着手の確かめと同じ見分け方(`isSameRepository`)で決める。
 *
 * @param deps プロダクトと作業項目の保存先と、設定のファイルを最後に読んだ結果の記憶。
 * @returns 登録したリポジトリを、名前の順に返す関数。
 */
export function createListRepositorySetups(deps: {
  readonly products: Pick<
    ProductRepository,
    "list" | "listRegisteredRepositories"
  >;
  readonly workItems: Pick<WorkItemRepository, "listUnfinished">;
  readonly configs: Pick<RepositoryConfigs, "last">;
}): ListRepositorySetups {
  return () => {
    const rows = deps.products.listRegisteredRepositories();
    const productRepositories = new Map(
      deps.products
        .list()
        .map((product) => [product.id, product.repositories] as const),
    );
    const setupOwners = deps.workItems
      .listUnfinished()
      .filter((item) => isSetupKind(item.kind))
      .flatMap((item) => {
        const productId = item.effectiveProductId;
        if (productId === null) return [];
        const repository = effectiveRepository(
          item.repository,
          productRepositories.get(productId),
        );
        return repository === null
          ? []
          : [
              ownerOfRepository(
                rows.filter((row) => row.productId === productId),
                repository,
              ),
            ];
      });
    return rows.map((row) => ({
      productId: row.productId,
      repository: row.fullName,
      config: deps.configs.last(row.fullName)?.read.kind ?? "unknown",
      setupInProgress: setupOwners.some((owner) =>
        isSameRepository(owner, row),
      ),
    }));
  };
}
