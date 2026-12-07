import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import type { StartBlocks } from "@/server/application/start-blocks";
import { awaitingApprovalRepositories } from "@/server/domain/repository-preparation";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItemSummary } from "@/server/domain/work-item";

/** 一覧に並べる作業項目に、最後の実行と着手できない理由を足したもの。 */
export type ListedWorkItem = WorkItemSummary & {
  /** 回数が一番大きい実行。実行がなければ null。 */
  readonly run: Run | null;
  /** 待機中の項目に着手できない理由。待機中でないか、着手できれば null。 */
  readonly startBlocker: StartBlocker | null;
};

/** 未完了の一覧と、終わった項目の数。 */
type WorkItemList = {
  /** 終わっていない項目。並び順の順。 */
  readonly items: ListedWorkItem[];
  /** 終わった(完了か中止の)項目の数。 */
  readonly doneCount: number;
  /** 終わった項目の数を、効いているプロダクトごとに数えたもの。キーはプロダクトの ID で、未定の項目と、項目のないプロダクトは入らない。 */
  readonly doneCountByProduct: ReadonlyMap<string, number>;
};

export type ListWorkItems = () => WorkItemList;

/**
 * 終わっていない作業項目の一覧と、終わった項目の数を返すユースケースを作る。
 *
 * 終わった項目は、数だけを返す。中身は `ListFinishedWorkItems` が、件数を区切って返す。
 * 一覧は読み直しのたびに読むので、増え続ける終わった項目を、毎回は読まないため。
 *
 * @param deps 作業項目、実行、プロダクトの保存先と、着手できない印の置き場と、リポジトリの準備の試みの保存先。プロダクトと準備の試みは、着手できない理由を決めるのに使う。
 * @returns 並び順の順に、最後の実行と着手できない理由を足した、終わっていない作業項目と、終わった項目の数を返す関数。
 */
export function createListWorkItems(deps: {
  readonly repository: Pick<
    WorkItemRepository,
    "listUnfinished" | "countFinished"
  >;
  readonly runs: Pick<RunRepository, "listLatest">;
  readonly products: Pick<
    ProductRepository,
    "list" | "listRegisteredRepositories"
  >;
  readonly blocks: Pick<StartBlocks, "get">;
  readonly preparations: Pick<PreparationRecords, "latest">;
}): ListWorkItems {
  return () => {
    const items = deps.repository.listUnfinished();
    const latestRuns = deps.runs.listLatest(items.map((item) => item.id));
    // 生きているプロダクトだけが並ぶ。効いているプロダクトの ID で引く。
    const productRepositories = new Map(
      deps.products
        .list()
        .map((product) => [product.id, product.repositories] as const),
    );
    const awaiting = awaitingApprovalRepositories(
      deps.products.listRegisteredRepositories(),
      (repository) => deps.preparations.latest(repository),
    );
    const finishedCounts = deps.repository.countFinished();
    return {
      items: items.map((item) => {
        const repositories =
          item.effectiveProductId === null
            ? undefined
            : productRepositories.get(item.effectiveProductId);
        return {
          ...item,
          run: latestRuns.get(item.id) ?? null,
          startBlocker: resolveWorkItemStart(
            item,
            repositories,
            deps.blocks,
            awaiting,
          ).startBlocker,
        };
      }),
      doneCount: [...finishedCounts.values()].reduce(
        (sum, count) => sum + count,
        0,
      ),
      doneCountByProduct: new Map(
        [...finishedCounts].flatMap(([productId, count]) =>
          productId === null ? [] : [[productId, count] as const],
        ),
      ),
    };
  };
}
