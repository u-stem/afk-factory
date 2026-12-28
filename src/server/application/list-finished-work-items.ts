import type { ListedWorkItem } from "@/server/application/list-work-items";
import { NOTHING_PENDING } from "@/server/application/nothing-pending";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type {
  FinishedPosition,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { ParentOf } from "@/server/application/work-item-lineage";

/** 終わったタスクの一覧の1回分。 */
type FinishedWorkItemPage = {
  /** 終わった新しい順のタスク。 */
  readonly items: ListedWorkItem[];
  /** 続きのタスクがあるか。 */
  readonly hasMore: boolean;
};

export type ListFinishedWorkItems = (query: {
  /** 返すタスクの上限。1 以上の整数。 */
  readonly limit: number;
  /** 絞るプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。 */
  readonly productId: string | undefined;
  /** 題と番号で探す文。省くか、空か空白だけなら絞らない。 */
  readonly search?: string;
  /** この位置より後ろのタスクだけを返す。省くと、いちばん新しいタスクから返す。`search` とは一緒に使わない。 */
  readonly after?: FinishedPosition;
}) => FinishedWorkItemPage;

/**
 * 終わった(完了か中止の)タスクを、終わった新しい順に、上限の件数まで返すユースケースを作る。
 *
 * 続きがあるかは、上限より1件多く読んで決める。数え直すための問い合わせを足さないため。
 * 終わっていないタスクにしか使わない欄は、いつも決まった値にする(`NOTHING_PENDING`)。
 * 実際に使うリポジトリは、決めるのにプロダクトのリポジトリを読むので、持たせない。null は「決まらない」と読めるため。
 *
 * サブタスクに分けた親かは、中止にした親をやり直しの候補から外すのに使うので、終わったタスクにも持たせる。
 * サブタスクの親も持たせる。一覧の行が、どの仕事の一部かを出すのに使う。
 *
 * @param deps タスクと実行と分割の保存先と、サブタスクの親を引く関数。
 * @returns 最後の実行を足したタスクと、続きがあるかを返す関数。
 */
export function createListFinishedWorkItems(deps: {
  readonly repository: Pick<WorkItemRepository, "listFinished">;
  readonly runs: Pick<RunRepository, "listLatest">;
  readonly splits: Pick<WorkItemSplitRepository, "listParentsAmong">;
  readonly parentOf: ParentOf;
}): ListFinishedWorkItems {
  return (query) => {
    const { limit } = query;
    const rows = deps.repository.listFinished({ ...query, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const ids = page.map((item) => item.id);
    const latestRuns = deps.runs.listLatest(ids);
    const splitParents = deps.splits.listParentsAmong(ids);
    return {
      items: page.map((item) => ({
        ...item,
        ...NOTHING_PENDING,
        run: latestRuns.get(item.id) ?? null,
        childrenProgress: null,
        splitParent: splitParents.has(item.id),
        parent: deps.parentOf(item.id),
      })),
      hasMore: rows.length > limit,
    };
  };
}
