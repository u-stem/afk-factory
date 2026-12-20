import type {
  DataLocation,
  DataLocationSource,
} from "@/server/application/ports/data-location";

export type GetDataLocation = () => Promise<DataLocation>;

/**
 * データの場所と、DB の大きさと、ディスクの空きを返すユースケースを作る。
 *
 * データのフォルダの大きさは含めない。測るのに数秒かかるので、`getWorkspaceUsage` が別に答える。
 *
 * @param deps 場所を読む元。
 * @returns 場所を返す関数。
 */
export function createGetDataLocation(deps: {
  readonly source: DataLocationSource;
}): GetDataLocation {
  return () => deps.source.read();
}
