import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { StartBlocks } from "@/server/application/start-blocks";
import { type StartBlocker, startBlocker } from "@/server/domain/start-blocker";
import type { WorkItemSummary } from "@/server/domain/work-item";
import { effectiveRepository } from "@/server/domain/work-item-repository-choice";

/** 一覧に並べる作業項目に、最後の実行と着手できない理由を足したもの。 */
export type ListedWorkItem = WorkItemSummary & {
  /** 回数が一番大きい実行。実行がなければ null。 */
  readonly run: Run | null;
  /** 待機中の項目に着手できない理由。待機中でないか、着手できれば null。 */
  readonly startBlocker: StartBlocker | null;
};

export type ListWorkItems = () => ListedWorkItem[];

/**
 * 作業項目の一覧を返すユースケースを作る。
 *
 * @param deps 作業項目、実行、プロダクトの保存先と、着手できない印の置き場。プロダクトは、着手できない理由を決めるのに使う。
 * @returns 並び順の順に、最後の実行と着手できない理由を足した作業項目を返す関数。
 */
export function createListWorkItems(deps: {
  readonly repository: Pick<WorkItemRepository, "list">;
  readonly runs: Pick<RunRepository, "listLatest">;
  readonly products: Pick<ProductRepository, "list">;
  readonly blocks: Pick<StartBlocks, "get">;
}): ListWorkItems {
  return () => {
    const items = deps.repository.list();
    const latestRuns = deps.runs.listLatest();
    // 生きているプロダクトだけが並ぶ。効いているプロダクトの ID で引く。
    const productRepositories = new Map(
      deps.products
        .list()
        .map((product) => [product.id, product.repositories] as const),
    );
    return items.map((item) => {
      const repositories =
        item.effectiveProductId === null
          ? undefined
          : productRepositories.get(item.effectiveProductId);
      return {
        ...item,
        run: latestRuns.get(item.id) ?? null,
        startBlocker: startBlocker({
          status: item.status,
          productRepositories: repositories,
          repository: effectiveRepository(item.repository, repositories),
          missingConfig: deps.blocks.get(item.id)?.reason === "missing_config",
        }),
      };
    });
  };
}
