import { useCallback, useEffect, useState } from "react";

import { fetchDockerOverview } from "@/client/features/docker/api/docker-api";
import type { SeenDocker } from "@/client/features/docker/lib/docker-text";
import { useLivePolling } from "@/client/hooks/use-live-polling";

// 読み直す間隔(ミリ秒)。1回に、`sbx` を何度か動かすので、画面のほかの読み直しより長くする。
const INTERVAL_MS = 10_000;

/**
 * Docker を使う作業の、準備と VM の様子を読み、ページを開いている間、読み直し続ける。
 *
 * 読めなかった回は、前に読めた様子のままにする。タブが隠れている間は、読み直さない。
 *
 * @returns 様子。まだ読んでいなければ `reading`、一度も読めていなければ `unreadable`。
 */
export function useDockerOverview(): SeenDocker {
  const [seen, setSeen] = useState<SeenDocker>("reading");
  const reload = useCallback(async () => {
    const next = await fetchDockerOverview();
    setSeen((last) => next ?? (last === "reading" ? "unreadable" : last));
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  useLivePolling(INTERVAL_MS, reload, false);
  return seen;
}
