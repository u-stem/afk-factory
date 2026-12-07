import type { PreparationAttention } from "@/server/application/attention";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import {
  isSameRepository,
  type StoredRepository,
} from "@/server/domain/repository-identity";
import { preparationView } from "@/server/domain/repository-preparation";

/**
 * 人の出番になっている、リポジトリの準備を集める。
 *
 * 承認待ちの案と、作れなかった案を挙げる。どちらも、人が動くまで、そのリポジトリの作業項目が着手できない。
 * 設定の画面の行と同じ値(`preparationView`)から決めるので、画面が出さない状態(案のない承認待ちなど)は挙げない。
 *
 * 同じリポジトリを複数のプロダクトに登録していても、1つにまとめる。
 * 移る先のプロダクトは、そのリポジトリを登録した、いちばん早く作ったプロダクト(作った時刻、同じなら ID の順)にする。
 * どのプロダクトのどの行から入っても、同じプロダクトへ移すため。
 *
 * @param deps プロダクトの保存先と、準備の試みの保存先と、設定のファイルの確かめの記憶。
 * @returns 人の出番の項目。リポジトリの名前の順。
 */
export function listPreparationSignals(deps: {
  readonly products: Pick<
    ProductRepository,
    "list" | "listRegisteredRepositories"
  >;
  readonly preparations: Pick<PreparationRecords, "latest">;
  readonly configs: Pick<RepositoryConfigs, "last">;
}): readonly PreparationAttention[] {
  // `list` は、プロダクトを作った順に返す。
  const rank = new Map(
    deps.products.list().map((product, index) => [product.id, index] as const),
  );
  const rankOf = (row: StoredRepository) =>
    rank.get(row.productId) ?? Number.POSITIVE_INFINITY;
  const kept: StoredRepository[] = [];
  for (const row of deps.products.listRegisteredRepositories()) {
    const index = kept.findIndex((other) => isSameRepository(other, row));
    const other = kept[index];
    if (other === undefined) kept.push(row);
    else if (rankOf(row) < rankOf(other)) kept[index] = row;
  }
  return kept.flatMap((row): PreparationAttention[] => {
    const view = preparationView(
      deps.preparations.latest(row),
      deps.configs.last(row.fullName)?.read.kind === "missing",
    );
    switch (view?.kind) {
      case "awaiting_approval":
        // 承認待ちに入るたびに版が上がる。確かめから戻った案は、新しい条件として知らせ直す。
        return [
          {
            key: `draft:${view.id}:${view.version}`,
            kind: "draft_awaiting_approval",
            repository: row.fullName,
            productId: row.productId,
          },
        ];
      case "failed":
        return [
          {
            key: `draft_failed:${view.id}`,
            kind: "draft_failed",
            repository: row.fullName,
            productId: row.productId,
          },
        ];
      default:
        return [];
    }
  });
}
