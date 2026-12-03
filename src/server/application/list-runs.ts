import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";

export type ListRuns = (workItemId: string) => readonly Run[];

/**
 * 作業項目の実行を返すユースケースを作る。
 *
 * @param deps 実行の保存先。
 * @returns 作業項目の実行を、新しい順に返す関数。
 */
export function createListRuns(deps: {
  readonly runs: Pick<RunRepository, "listByWorkItem">;
}): ListRuns {
  return (workItemId) => deps.runs.listByWorkItem(workItemId);
}
