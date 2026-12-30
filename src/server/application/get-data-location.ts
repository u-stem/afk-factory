import type {
  DataLocation,
  DataLocationSource,
  WorkspaceUsageStore,
} from "@/server/application/ports/data-location";

/** 画面に出す、データの場所。 */
type DataLocationAnswer = DataLocation & {
  readonly workspace: {
    /** データのフォルダの、最後に測れた大きさ(バイト)。一度も測れていなければ null。 */
    readonly lastBytes: number | null;
  };
};

export type GetDataLocation = () => Promise<DataLocationAnswer>;

/**
 * データの場所と、DB の大きさと、ディスクの空きを返すユースケースを作る。
 *
 * データのフォルダの大きさは、測らずに、最後に測れた値を添える。測るのに10秒以上かかることがあるためである。今の大きさは、`getWorkspaceUsage` が別に答える。
 *
 * @param deps `source` は場所を読む元。`store` は、最後に測れた大きさの置き場。
 * @returns 場所を返す関数。
 */
export function createGetDataLocation(deps: {
  readonly source: DataLocationSource;
  readonly store: Pick<WorkspaceUsageStore, "read">;
}): GetDataLocation {
  return async () => {
    const [location, lastBytes] = await Promise.all([
      deps.source.read(),
      deps.store.read(),
    ]);
    return { ...location, workspace: { ...location.workspace, lastBytes } };
  };
}
