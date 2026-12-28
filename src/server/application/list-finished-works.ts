import type { ListedWorkItem } from "@/server/application/list-work-items";
import { NOTHING_PENDING } from "@/server/application/nothing-pending";
import type { Clock } from "@/server/application/ports/clock";
import type { FinishedWorkSource } from "@/server/application/ports/finished-work-source";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { ParentOf } from "@/server/application/work-item-lineage";
import type { WorkFilter } from "@/server/domain/work-filter";
import { childrenProgressOf } from "@/server/domain/work-item-split";

/** 終わった仕事の一覧の1回分。 */
type FinishedWorkPage = {
  /** 最後に終わった新しい順の仕事。サブタスクに分けた仕事では、親のタスクに、サブタスクのリンクと進み具合を持たせる。 */
  readonly works: readonly ListedWorkItem[];
  /** 続きの仕事があるか。 */
  readonly hasMore: boolean;
};

export type ListFinishedWorks = (query: {
  /** 返す仕事の上限。1 以上の整数。サブタスクは数えない。 */
  readonly limit: number;
  /** 絞るプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。 */
  readonly productId: string | undefined;
  /** 絞る条件。親かサブタスクのどれか1件が、すべての条件に当たる仕事を並べる。 */
  readonly filter: WorkFilter;
}) => FinishedWorkPage;

/**
 * 終わった(完了か中止の)タスクを、仕事ごとに、最後に終わった新しい順に返すユースケースを作る。履歴と、一覧の「最近終了したもの」が使う。
 *
 * サブタスクは、親の1件にまとめる(`FinishedWorkSource`)。親がまだ終わっていなければ、親の状態は終わっていないままである。
 * タスクごとに読む一覧(`createListFinishedWorkItems`)は、CLI と MCP の入口と、⌘K が使う。
 *
 * @param deps 仕事ごとの読み口、タスクと実行と分割の保存先と、サブタスクの親を引く関数と、時計。
 * @returns 仕事と、続きがあるかを返す関数。続きがあるかは、上限より1件多く読んで決める。
 */
export function createListFinishedWorks(deps: {
  readonly works: FinishedWorkSource;
  readonly repository: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "listLatest">;
  readonly splits: Pick<WorkItemSplitRepository, "listChildLinks">;
  readonly parentOf: ParentOf;
  readonly clock: Clock;
}): ListFinishedWorks {
  return (query) => {
    const found = deps.works.listFinishedWorkIds({
      ...query,
      limit: query.limit + 1,
      now: deps.clock.now(),
    });
    const page = found.slice(0, query.limit);
    const latestRuns = deps.runs.listLatest(page);
    return {
      works: page.flatMap((id) => {
        const item = deps.repository.findById(id);
        if (item === undefined) return [];
        return [
          {
            ...item,
            ...NOTHING_PENDING,
            finishedAt: item.finishedAt ?? null,
            run: latestRuns.get(id) ?? null,
            parent: deps.parentOf(id),
            ...familyOf(deps.splits.listChildLinks(id)),
          },
        ];
      }),
      hasMore: found.length > query.limit,
    };
  };
}

// サブタスクに分けた親の、サブタスクのリンクと進み具合。ごみ箱のサブタスクは、開けないので、リンクにしない。
function familyOf(
  children: ReturnType<WorkItemSplitRepository["listChildLinks"]>,
): Pick<ListedWorkItem, "splitParent" | "childrenProgress" | "children"> {
  if (children.length === 0) {
    return { splitParent: false, childrenProgress: null, children: null };
  }
  return {
    splitParent: true,
    childrenProgress: childrenProgressOf(children),
    children: children
      .filter(({ deleted }) => !deleted)
      .map(({ id, number, title, status }) => ({ id, number, title, status })),
  };
}
