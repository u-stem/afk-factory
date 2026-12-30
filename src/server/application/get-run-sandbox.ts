import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import {
  readRunSandboxStatus,
  type RunSandboxReads,
  type RunSandboxStatus,
} from "@/server/application/run-sandbox-status";
import { workTreeOwnerId } from "@/server/domain/run";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * タスクの最新の実行が使う VM の様子を読む。
 *
 * @param workItemId タスクの ID。
 * @returns VM の様子。VM がなければ `sandbox` が null。VM の様子を読めなければ `unreadable`。タスクがなければ undefined。
 */
export type GetRunSandbox = (
  workItemId: string,
) => Promise<
  { readonly sandbox: RunSandboxStatus | null } | "unreadable" | undefined
>;

/**
 * タスクの最新の実行が使う VM の様子を読むユースケースを作る。
 *
 * 控えのない実行では、`sbx` を呼ばない。画面が、VM を使わないタスクでも聞くため。
 *
 * @param deps タスクと実行の保存先と、VM を読むもの。
 */
export function createGetRunSandbox(deps: {
  readonly workItems: {
    readonly findById: (id: string) => Pick<WorkItem, "status"> | undefined;
  };
  readonly runs: Pick<RunRepository, "listLatest">;
  /** VM の控えと、様子の読み口。VM を使わないサーバーでは undefined。 */
  readonly sandboxes:
    | (RunSandboxReads & { readonly records: Pick<RunSandboxRecords, "list"> })
    | undefined;
}): GetRunSandbox {
  return async (workItemId) => {
    if (deps.workItems.findById(workItemId) === undefined) return undefined;
    const run = deps.runs.listLatest([workItemId]).get(workItemId);
    if (run === undefined || deps.sandboxes === undefined) {
      return { sandbox: null };
    }
    const ownerId = workTreeOwnerId(run);
    if (!deps.sandboxes.records.list().includes(ownerId)) {
      return { sandbox: null };
    }
    const working = () =>
      deps.workItems.findById(workItemId)?.status === "running";
    const sandbox = await readRunSandboxStatus(
      deps.sandboxes,
      ownerId,
      working,
    );
    return sandbox === "unreadable" ? sandbox : { sandbox };
  };
}
