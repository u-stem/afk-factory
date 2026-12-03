import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

export type ListRuns = (workItemId: string) => readonly Run[] | undefined;

/**
 * 作業項目の実行を返すユースケースを作る。
 *
 * @param deps 実行の保存先と、作業項目の保存先。作業項目の保存先は、項目があるかを確かめるのに使う。
 * @returns 作業項目の実行を、新しい順に返す関数。作業項目がないか、削除してあれば `undefined` を返す。
 */
export function createListRuns(deps: {
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): ListRuns {
  return (workItemId) =>
    deps.workItems.findById(workItemId) === undefined
      ? undefined
      : deps.runs.listByWorkItem(workItemId);
}
