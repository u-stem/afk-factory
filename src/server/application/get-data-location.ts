import type {
  DataLocation,
  DataLocationSource,
  WorkspaceUsageStore,
} from "@/server/application/ports/data-location";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";

/** 画面に出す、データの場所。 */
type DataLocationAnswer = DataLocation & {
  readonly workspace: {
    /** データのフォルダの、最後に測れた大きさ(バイト)。一度も測れていなければ null。 */
    readonly lastBytes: number | null;
  };
  /** 作業のフォルダを残している、中止したタスクの、中止の時刻。古い順。残す日数を短くする前に、消える数を伝えるため。 */
  readonly canceledWorkAt: readonly Date[];
};

export type GetDataLocation = () => Promise<DataLocationAnswer>;

/**
 * データの場所と、DB の大きさと、ディスクの空きを返すユースケースを作る。
 *
 * データのフォルダの大きさは、測らずに、最後に測れた値を添える。測るのに10秒以上かかることがあるためである。今の大きさは、`getWorkspaceUsage` が別に答える。
 *
 * @param deps `source` は場所を読む元。`store` は、最後に測れた大きさの置き場。`cleanups` は、片付けの予定の保存先。
 * @returns 場所を返す関数。
 */
export function createGetDataLocation(deps: {
  readonly source: DataLocationSource;
  readonly store: Pick<WorkspaceUsageStore, "read">;
  readonly cleanups: Pick<RunCleanupRepository, "listCanceledAt">;
}): GetDataLocation {
  return async () => {
    const [location, lastBytes] = await Promise.all([
      deps.source.read(),
      deps.store.read(),
    ]);
    return {
      ...location,
      workspace: { ...location.workspace, lastBytes },
      canceledWorkAt: deps.cleanups.listCanceledAt(),
    };
  };
}
