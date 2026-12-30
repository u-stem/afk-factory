import { useEffect, useState } from "react";

import { fetchWorkspaceBytes } from "@/client/features/data-location/api/data-location-api";
import type { WorkspaceUsage } from "@/client/features/data-location/lib/data-location-text";
import { settleWorkspaceUsage } from "@/client/features/data-location/lib/workspace-usage-state";

/**
 * データのフォルダの大きさを、サーバーに測らせて受け取る。
 *
 * 測るのに10秒以上かかることがあるので、行を出した後に頼み、答えるまでは `measuring` にする。
 * 測れなかったときと、通信が届かなかったときは、`bytes` が null の `measured` にする。
 * ページを離れたら、通信を切り、遅れて届いた答えは捨てる。
 *
 * @returns 測りの様子。
 */
export function useWorkspaceUsage(): WorkspaceUsage {
  const [usage, setUsage] = useState<WorkspaceUsage>({ kind: "measuring" });

  useEffect(() => {
    const controller = new AbortController();
    void fetchWorkspaceBytes(controller.signal).then((bytes) => {
      setUsage((current) =>
        settleWorkspaceUsage(current, bytes, controller.signal.aborted),
      );
    });
    return () => controller.abort();
  }, []);

  return usage;
}
