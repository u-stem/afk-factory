import { useCallback, useState } from "react";

import {
  fetchPhones,
  type PhonesView,
} from "@/client/features/phones/api/phones-api";
import { useLivePolling } from "@/client/hooks/use-live-polling";
import { createKeyedSingleFlight } from "@/client/lib/single-flight";

// 登録の番号が、デバイスに出てから Mac に出るまでの待ちを、短くする。このページを開いている間だけ読む。
const POLL_MS = 2000;

/** 操作を送る関数。`target` は、操作の対象(登録の求めかデバイスの ID か、受け付けそのもの)。 */
export type RunPhoneAction = (
  target: string,
  send: () => Promise<boolean>,
) => Promise<void>;

/**
 * 設定の「デバイス」のページの様子と操作。開いている間、読み直し続ける。
 *
 * @param initial ページを開いたときに読めた様子。読めなかったときは null。
 * @returns `run` は、操作を送ってから、様子を読み直す。同じ対象(`target`)の操作を待っている間に呼んでも、何もしない。`failed` は、最後の操作が通らなかったか。
 */
export function usePhones(initial: PhonesView | null): {
  readonly view: PhonesView | null;
  readonly failed: boolean;
  readonly run: RunPhoneAction;
} {
  const [view, setView] = useState(initial);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    const next = await fetchPhones();
    if (next !== null) setView(next);
  }, []);
  useLivePolling(POLL_MS, reload, false);
  // 続けて押すと、2回目は、もう済んだ登録を求めて断られ、通っているのに失敗の文が出る。
  const [once] = useState(() => createKeyedSingleFlight<string>());
  const run = useCallback<RunPhoneAction>(
    (target, send) =>
      once(target, async () => {
        setFailed(false);
        const ok = await send();
        await reload();
        setFailed(!ok);
      }),
    [once, reload],
  );
  return { view, failed, run };
}
