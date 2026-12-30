import { useCallback, useEffect, useState } from "react";

import { fetchRunSandbox } from "@/client/features/work-items/api/run-sandbox-api";
import { useLivePolling } from "@/client/hooks/use-live-polling";
import type { RunSandbox } from "@/shared/api-types";

// 読み直す間隔(ミリ秒)。1回に、VM の中でコマンドを1つ動かすので、画面のほかの読み直しより長くする。
const INTERVAL_MS = 10_000;

/**
 * 今の実行が使う VM の様子を読み、描いている間、読み直し続ける。
 *
 * 読めなかった回は、前に読めた様子のままにする。タブが隠れている間は、読み直さない。
 *
 * @param itemId タスクの ID。
 * @param asks サーバーに聞くか。
 * @returns VM の様子。VM がないか、まだ読んでいないか、聞かなければ null。
 */
export function useRunSandbox(
  itemId: string,
  asks: boolean,
): RunSandbox | null {
  const [sandbox, setSandbox] = useState<RunSandbox | null>(null);
  const reload = useCallback(async () => {
    const next = await fetchRunSandbox(itemId);
    if (next !== undefined) setSandbox(next);
  }, [itemId]);
  useEffect(() => {
    if (asks) void reload();
  }, [asks, reload]);
  useLivePolling(asks ? INTERVAL_MS : null, reload, false);
  return asks ? sandbox : null;
}
