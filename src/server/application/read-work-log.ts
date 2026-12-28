import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkLogReader } from "@/server/application/ports/work-log-reader";
import { workTreePath } from "@/server/application/run-paths";
import {
  type LaunchCallSummary,
  summarizeLaunchCalls,
} from "@/server/domain/launch-calls";
import { workTreeOwnerId } from "@/server/domain/run";
import {
  buildWorkLog,
  type LaunchEntry,
  type WorkLogEntry,
} from "@/server/domain/work-log";

/**
 * 画面に渡す起動の件。起動の鍵は渡さず、その起動のモデルの呼び出しの内訳(`calls`)を持つ。
 *
 * `calls` は、記録がない起動と、記録を読めなかったときは null。
 */
type PublishedLaunchEntry = Omit<LaunchEntry, "launchKey"> & {
  readonly calls: LaunchCallSummary | null;
};

/** 画面に渡す作業ログの件。起動の件だけが、`WorkLogEntry` と違う。 */
type PublishedWorkLogEntry =
  Exclude<WorkLogEntry, { readonly kind: "launch" }> | PublishedLaunchEntry;

/** 実行の作業ログ。`headCut` は、出力が大きいので、先頭を読まなかったか。 */
type WorkLog = {
  readonly entries: readonly PublishedWorkLogEntry[];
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
 * 続きの実行と修正の実行は、前の実行の作業のフォルダで動くので、そのフォルダからのパスにする(`workTreeOwnerId`)。
 * 起動の件には、起動の印の鍵で、その起動のモデルの呼び出しの内訳を結ぶ(`calls`)。
 * 鍵は、実行の出力にあって、エージェントが書き換えられる。結ぶ記録は、この実行のものだけを読む(`listByRun`)。
 * 記録は読むための内訳なので、読めなくても作業ログは返す。そのときは、どの起動の内訳も null にし、ログに残す。
 * 鍵を持つ起動が1つもないときは、記録を読まない。
 * タスクがないか、削除してあるとき、実行がないとき、実行がほかのタスクのものであるときは、`not_found` にする。
 * 出力のファイルがなければ、空の作業ログを返す。起動する前に失敗した実行が、これに当たる。
 *
 * @param deps タスクと実行の保存先と、実行の出力を読む ports と、モデルの呼び出しの記録の保存先と、ログ。
 *   `dirs.runs` は、実行の場所を置くフォルダの絶対パス。エージェントが知るパスに合わせるため、シンボリックリンクを解いたものを渡す。
 * @returns タスクと実行の ID を受け取り、作業ログか理由を返す関数。
 */
export function createReadWorkLog(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly logs: Pick<WorkLogReader, "read">;
  readonly dirs: { readonly runs: string };
  readonly calls: Pick<AgentApiCallRepository, "listByRun">;
  readonly logError: (message: string, error: unknown) => void;
}): ReadWorkLog {
  return async (workItemId, runId) => {
    if (deps.workItems.findById(workItemId) === undefined) return NOT_FOUND;
    const run = deps.runs.findById(runId);
    if (run === undefined || run.workItemId !== workItemId) return NOT_FOUND;
    const source = await deps.logs.read(runId);
    const built = buildWorkLog(
      source.lines,
      workTreePath(deps.dirs, workTreeOwnerId(run)),
    );
    // 鍵を持つ起動がなければ、記録を読まない。
    const calls = built.some(
      (entry) => entry.kind === "launch" && entry.launchKey !== null,
    )
      ? readCalls(deps, runId)
      : new Map<string, never>();
    const entries = built.map((entry): PublishedWorkLogEntry => {
      if (entry.kind !== "launch") return entry;
      const { launchKey, ...launch } = entry;
      const launchCalls = launchKey === null ? undefined : calls.get(launchKey);
      return {
        ...launch,
        calls:
          launchCalls === undefined ? null : summarizeLaunchCalls(launchCalls),
      };
    });
    return { ok: true, value: { entries, headCut: source.headCut } };
  };
}

// 実行の記録を読む。読めなければ、空にして、ログに残す。作業ログは、記録がなくても読めるため。
function readCalls(
  deps: Pick<Parameters<typeof createReadWorkLog>[0], "calls" | "logError">,
  runId: string,
): ReturnType<AgentApiCallRepository["listByRun"]> {
  try {
    return deps.calls.listByRun(runId);
  } catch (error) {
    deps.logError(
      `Failed to read the model calls of run ${runId}; showing the work log without them:`,
      error,
    );
    return new Map();
  }
}
