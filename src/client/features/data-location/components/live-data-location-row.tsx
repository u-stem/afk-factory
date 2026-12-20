import type { DataLocation } from "@/client/features/data-location/api/data-location-api";
import { DataLocationRow } from "@/client/features/data-location/components/data-location-row";
import { useWorkspaceUsage } from "@/client/features/data-location/hooks/use-workspace-usage";

/**
 * 設定の「全般」のページの「データの場所」の行に、データのフォルダの量の測りを持たせる。
 *
 * 場所は、ルートの loader が読んだものを受け取る(すぐに出すため)。量は、行を出した後に、フックが測らせる。
 * 絵と文字の決め方は `DataLocationRow` と `describeDataLocation` にある。
 *
 * @param location ルートの loader が読んだ、場所と、DB の量と、ディスクの空き。
 */
export function LiveDataLocationRow({ location }: { location: DataLocation }) {
  const usage = useWorkspaceUsage();
  return <DataLocationRow location={location} usage={usage} />;
}
