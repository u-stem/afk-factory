import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createPreparationViewOf } from "@/server/application/preparation-views";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { ItemPreparation } from "@/server/domain/repository-preparation";
import { isCanceledMidRun } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";

/** 詳細に出す作業項目。実際に使うリポジトリと、着手できない理由と、設定のファイルの形が合わない場所と、準備の状況を足してある。 */
export type WorkItemDetail = WorkItem & {
  /** 実際に使うリポジトリの正式な表記。決まらなければ null。 */
  readonly effectiveRepository: string | null;
  /** 待機中の項目に着手できない理由。待機中でないか、着手できれば null。 */
  readonly startBlocker: StartBlocker | null;
  /** 設定のファイルの形が合わない場所と、上限を超えて持たなかった件数。着手できない理由が `invalid_config` のときだけで、ほかは null。 */
  readonly configIssues: RepoConfigIssues | null;
  /** 着手できない理由が `missing_config` のときの、リポジトリの準備の状況。ほかは null。 */
  readonly preparation: ItemPreparation | null;
  /** 進行中か一時停止から中止したか(`isCanceledMidRun`)。画面が、プロダクトとリポジトリを変えられないかを決めるのに使う。 */
  readonly canceledMidRun: boolean;
};

export type GetWorkItem = (id: string) => WorkItemDetail | undefined;

/**
 * 作業項目を1件返すユースケースを作る。
 *
 * @param deps 保存先と、プロダクトの保存先と、実行の保存先と、着手できない印の置き場と、リポジトリの準備の試みの保存先と、設定のファイルの確かめの記憶。プロダクトの保存先と準備の試みと確かめの記憶は、実際に使うリポジトリと着手できない理由と準備の状況を決めるのに使う。
 *   実行の保存先は、進行中か一時停止から中止したかを決めるのに使う。
 * @returns ID の作業項目の全体に実際に使うリポジトリと着手できない理由と設定のファイルの形が合わない場所と準備の状況を足して返し、なければ `undefined` を返す関数。
 */
export function createGetWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly products: Pick<ProductRepository, "findById">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly blocks: Pick<StartBlocks, "get">;
  readonly preparations: Pick<PreparationRecords, "latest">;
  readonly configs: Pick<RepositoryConfigs, "last">;
}): GetWorkItem {
  return (id) => {
    const item = deps.repository.findById(id);
    if (item === undefined) return undefined;
    // 生きているプロダクトだけから決める。消したプロダクトは、効いているプロダクトが null になる。
    const product =
      item.effectiveProductId === null
        ? undefined
        : deps.products.findById(item.effectiveProductId);
    const repositories = product?.repositories.map(
      (repository) => repository.fullName,
    );
    // 設定の画面の行と同じく、プロダクトの行(GitHub の ID と名前)で最新の試みを引く。
    const viewOf = createPreparationViewOf({
      ...deps,
      rows: () =>
        (product?.repositories ?? []).map((repository) => ({
          ...repository,
          productId: product?.id ?? "",
        })),
    });
    // 実行は新しい順に並ぶので、最初が最新である。
    const [latestRun] = deps.runs.listByWorkItem(id);
    return {
      ...item,
      ...resolveWorkItemStart(item, repositories, deps.blocks, (repository) =>
        product === undefined ? null : viewOf(product.id, repository),
      ),
      canceledMidRun: isCanceledMidRun(item.status, latestRun?.result),
    };
  };
}
