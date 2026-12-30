import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunSandbox } from "@/server/application/ports/run-sandbox";
import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type { SandboxUsageReader } from "@/server/application/ports/sandbox-usage-reader";
import { workTreeOwnerId } from "@/server/domain/run";
import { sandboxNameOf } from "@/server/domain/run-place";
import type { SandboxUsage } from "@/server/domain/sandbox-usage";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * タスクの最新の実行が使う VM の様子。
 *
 * - `making`: 用意している(作っているか、起こしている)
 * - `running`: 動いている。`usage` は、中を読めなければ null
 * - `stopped`: 止めて残してある。続きが、同じ VM を使う
 */
type RunSandboxStatus =
  | { readonly state: "making" }
  | { readonly state: "running"; readonly usage: SandboxUsage | null }
  | { readonly state: "stopped" };

/**
 * タスクの最新の実行が使う VM の様子を読む。
 *
 * @param workItemId タスクの ID。
 * @returns VM の様子。VM がなければ `sandbox` が null。VM の一覧を読めなければ `unreadable`。タスクがなければ undefined。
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
 * 動いている VM の中は、片付けと同じ錠を通して読む。読む途中で片付けが止めると、読むコマンドが、止めた VM を起こすためである。
 *
 * @param deps タスクと実行の保存先と、VM を読むもの。
 */
export function createGetRunSandbox(deps: {
  readonly workItems: {
    readonly findById: (id: string) => Pick<WorkItem, "status"> | undefined;
  };
  readonly runs: Pick<RunRepository, "listLatest">;
  /** VM の控え、VM の一覧と中の読み口、VM の名前ごとに仕事を1つずつ流す錠。VM を使わないサーバーでは undefined。 */
  readonly sandboxes: SandboxReads | undefined;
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
    const name = sandboxNameOf(ownerId);
    const working = () =>
      deps.workItems.findById(workItemId)?.status === "running";
    const sandbox = await statusOf(deps.sandboxes, name, working);
    return sandbox === "unreadable" ? sandbox : { sandbox };
  };
}

type SandboxReads = {
  readonly records: Pick<RunSandboxRecords, "list">;
  readonly sandbox: Pick<RunSandbox, "list">;
  readonly usage: SandboxUsageReader;
  readonly turn: <T>(name: string, task: () => Promise<T>) => Promise<T>;
};

// `working` は、タスクが今進行中かを読む。進行中なら、動いていない VM は、これから動く。錠を待つ間に変わりうるので、使うたびに読む。
async function statusOf(
  deps: SandboxReads,
  name: string,
  working: () => boolean,
): Promise<RunSandboxStatus | null | "unreadable"> {
  const restingOf = async (): Promise<
    RunSandboxStatus | null | "unreadable" | undefined
  > => {
    const sandboxes = await deps.sandbox.list();
    if (sandboxes === undefined) return "unreadable";
    const found = sandboxes.find((one) => one.name === name);
    if (found?.running === true) return undefined;
    if (working()) return { state: "making" };
    return found === undefined ? null : { state: "stopped" };
  };
  const resting = await restingOf();
  if (resting !== undefined) return resting;
  return deps.turn(name, async () => {
    // 錠を待つ間に、片付けが止めたかもしれない。
    const stopped = await restingOf();
    if (stopped !== undefined) return stopped;
    return { state: "running", usage: (await deps.usage.read(name)) ?? null };
  });
}
