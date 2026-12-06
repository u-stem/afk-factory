import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/** 実行のタブに並べる実行。`prClosed` は、PR がマージされずに閉じられた実行か。 */
export type ListedRun = Run & { readonly prClosed: boolean };

export type ListRuns = (workItemId: string) => readonly ListedRun[] | undefined;

/**
 * 作業項目の実行を返すユースケースを作る。
 *
 * PR がマージされずに閉じられた実行には `prClosed` を立てる。画面が、閉じた理由を選ぶ並びを置くため。
 *
 * @param deps 実行の保存先と、作業項目の保存先。作業項目の保存先は、項目があるかを確かめるのに使う。
 * @returns 作業項目の実行を、新しい順に返す関数。作業項目がないか、削除してあれば `undefined` を返す。
 */
export function createListRuns(deps: {
  readonly runs: Pick<
    RunRepository,
    "listByWorkItem" | "closedPullRequestRunIds"
  >;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): ListRuns {
  return (workItemId) => {
    if (deps.workItems.findById(workItemId) === undefined) return undefined;
    const closed = deps.runs.closedPullRequestRunIds(workItemId);
    return deps.runs
      .listByWorkItem(workItemId)
      .map((run) => ({ ...run, prClosed: closed.has(run.id) }));
  };
}
