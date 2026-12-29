import { useCallback, useState } from "react";

import {
  fetchPhones,
  type PhonesView,
} from "@/client/features/phones/api/phones-api";
import { useLivePolling } from "@/client/hooks/use-live-polling";

// 登録の番号が、デバイスに出てから Mac に出るまでの待ちを、短くする。このページを開いている間だけ読む。
const POLL_MS = 2000;

/**
 * 設定の「デバイス」のページの様子と操作。開いている間、読み直し続ける。
 *
 * @param initial ページを開いたときに読めた様子。読めなかったときは null。
 * @returns `run` は、操作を送ってから、様子を読み直す。`failed` は、最後の操作が通らなかったか。
 */
export function usePhones(initial: PhonesView | null): {
  readonly view: PhonesView | null;
  readonly failed: boolean;
  readonly run: (send: () => Promise<boolean>) => Promise<boolean>;
} {
  const [view, setView] = useState(initial);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    const next = await fetchPhones();
    if (next !== null) setView(next);
  }, []);
  useLivePolling(POLL_MS, reload, false);
  const run = useCallback(
    async (send: () => Promise<boolean>) => {
      setFailed(false);
      const ok = await send();
      await reload();
      setFailed(!ok);
      return ok;
    },
    [reload],
  );
  return { view, failed, run };
}
