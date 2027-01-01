import type { ReactNode } from "react";

import type { DataLocation } from "@/client/features/data-location/api/data-location-api";
import { DataLocationGroup } from "@/client/features/data-location/components/data-location-group";
import { useWorkspaceUsage } from "@/client/features/data-location/hooks/use-workspace-usage";

/**
 * 設定の「全般」のページの「データの場所」に、データのフォルダの量の測りを持たせる。
 *
 * 場所は、ルートの loader が読んだものを受け取る(すぐに出すため)。量は、行を出した後に、フックが測らせる。
 * 絵と文字の決め方は `DataLocationGroup` と `describeDataLocation` にある。
 *
 * @param location ルートの loader が読んだ、場所と、DB の量と、ディスクの空き。
 * @param children 量の下に並べる行(`DataLocationGroup`)。
 */
export function LiveDataLocationGroup({
  location,
  children,
}: {
  location: DataLocation;
  children?: ReactNode;
}) {
  const usage = useWorkspaceUsage();
  return (
    <DataLocationGroup location={location} usage={usage}>
      {children}
    </DataLocationGroup>
  );
}
