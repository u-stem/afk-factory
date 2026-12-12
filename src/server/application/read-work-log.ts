import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkLogReader } from "@/server/application/ports/work-log-reader";
import { buildWorkLog, type WorkLogEntry } from "@/server/domain/work-log";

/** 実行の作業ログ。`headCut` は、出力が大きいので、先頭を読まなかったか。 */
type WorkLog = {
  readonly entries: readonly WorkLogEntry[];
  readonly headCut: boolean;
};

export type ReadWorkLog = (
  workItemId: string,
  runId: string,
) => Promise<
  | { readonly ok: true; readonly value: WorkLog }
  | { readonly ok: false; readonly reason: "not_found" }
>;

const NOT_FOUND = { ok: false, reason: "not_found" } as const;

/**
 * 実行の作業ログを返すユースケースを作る。
 *
 * エージェントが書いた出力を、見せてよい形に整えて返す。整え方は `buildWorkLog` が決める。
 * 作業項目がないか、削除してあるとき、実行がないとき、実行がほかの作業項目のものであるときは、`not_found` にする。
 * 出力のファイルがなければ、空の作業ログを返す。起動する前に失敗した実行が、これに当たる。
 *
 * @param deps 作業項目と実行の保存先と、実行の出力を読む ports。
 * @returns 作業項目と実行の ID を受け取り、作業ログか理由を返す関数。
 */
export function createReadWorkLog(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly logs: WorkLogReader;
}): ReadWorkLog {
  return async (workItemId, runId) => {
    if (deps.workItems.findById(workItemId) === undefined) return NOT_FOUND;
    const run = deps.runs.findById(runId);
    if (run === undefined || run.workItemId !== workItemId) return NOT_FOUND;
    const source = await deps.logs.read(runId);
    return {
      ok: true,
      value: { entries: buildWorkLog(source.lines), headCut: source.headCut },
    };
  };
}
