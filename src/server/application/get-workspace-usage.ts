import type { Clock } from "@/server/application/ports/clock";
import type {
  WorkspaceMeter,
  WorkspaceUsageStore,
} from "@/server/application/ports/data-location";

/** 測った大きさを使い回す長さ(ミリ秒)。設定を開くたびに、時間のかかる測りを繰り返さないため。 */
export const WORKSPACE_USAGE_REUSE_MS = 3 * 60 * 1000;

/** 測れなかった答えを使い回す長さ(ミリ秒)。一時の失敗を長く引きずらず、続けて失敗する測りを重ねないため。 */
export const WORKSPACE_USAGE_FAILURE_REUSE_MS = 30 * 1000;

/** データのフォルダの、大きくなるものの合計。測れなければ null。 */
type WorkspaceUsage = { readonly workspaceBytes: number | null };

export type GetWorkspaceUsage = () => Promise<WorkspaceUsage>;

/**
 * データのフォルダの大きさを答えるユースケースを作る。測り終えてから答える。
 *
 * 測りは重い(66万ファイルで約12秒)ので、重ねて動かさない。測っている間に来た呼び出しは、同じ測りの答えを待つ。
 * 測り終えた答えは、`WORKSPACE_USAGE_REUSE_MS` の間、使い回す。測れなかった答えは、`WORKSPACE_USAGE_FAILURE_REUSE_MS` だけ使い回す。
 * 測れた値は残し、次に設定を開いたときに、測り終える前に出せるようにする(`createGetDataLocation`)。
 *
 * @param deps `meter` は大きさを測る元。`store` は、測れた値の置き場。`clock` は、答えを使い回す長さを決める時刻。
 * @returns 大きさを返す関数。
 */
export function createGetWorkspaceUsage(deps: {
  readonly meter: WorkspaceMeter;
  readonly store: Pick<WorkspaceUsageStore, "write">;
  readonly clock: Clock;
}): GetWorkspaceUsage {
  let running: Promise<WorkspaceUsage> | null = null;
  let last: { readonly usage: WorkspaceUsage; readonly atMs: number } | null =
    null;

  async function measure(): Promise<WorkspaceUsage> {
    const workspaceBytes = await deps.meter.measure();
    const usage = { workspaceBytes };
    last = { usage, atMs: deps.clock.now().getTime() };
    if (workspaceBytes !== null) await deps.store.write(workspaceBytes);
    return usage;
  }

  return () => {
    if (running !== null) return running;
    if (last !== null) {
      const reuseMs =
        last.usage.workspaceBytes === null
          ? WORKSPACE_USAGE_FAILURE_REUSE_MS
          : WORKSPACE_USAGE_REUSE_MS;
      if (deps.clock.now().getTime() - last.atMs < reuseMs) {
        return Promise.resolve(last.usage);
      }
    }
    running = measure().finally(() => {
      running = null;
    });
    return running;
  };
}
