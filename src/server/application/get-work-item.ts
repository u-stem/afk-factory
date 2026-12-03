import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { StartBlocks } from "@/server/application/start-blocks";
import { type StartBlocker, startBlocker } from "@/server/domain/start-blocker";
import type { WorkItem } from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/** 詳細に出す作業項目。実際に使うリポジトリと、着手できない理由を足してある。 */
export type WorkItemDetail = WorkItem & {
  /** 実際に使うリポジトリの正式な表記。決まらなければ null。 */
  readonly effectiveRepository: string | null;
  /** 待機中の項目に着手できない理由。待機中でないか、着手できれば null。 */
  readonly startBlocker: StartBlocker | null;
};

export type GetWorkItem = (id: string) => WorkItemDetail | undefined;

/**
 * 作業項目を1件返すユースケースを作る。
 *
 * @param deps 保存先と、プロダクトの保存先と、着手できない印の置き場。プロダクトの保存先は、実際に使うリポジトリと着手できない理由を決めるのに使う。
 * @returns ID の作業項目の全体に実際に使うリポジトリと着手できない理由を足して返し、なければ `undefined` を返す関数。
 */
export function createGetWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly products: Pick<ProductRepository, "findById">;
  readonly blocks: Pick<StartBlocks, "get">;
}): GetWorkItem {
  return (id) => {
    const item = deps.repository.findById(id);
    if (item === undefined) return undefined;
    // 生きているプロダクトだけから決める。消したプロダクトは、効いているプロダクトが null になる。
    const repositories =
      item.effectiveProductId === null
        ? undefined
        : deps.products
            .findById(item.effectiveProductId)
            ?.repositories.map((repository) => repository.fullName);
    const repository = effectiveRepository(item.repository, repositories);
    return {
      ...item,
      effectiveRepository: repository,
      startBlocker: startBlocker({
        status: item.status,
        productRepositories: repositories,
        repository,
        missingConfig: deps.blocks.get(id)?.reason === "missing_config",
      }),
    };
  };
}
