import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import { fetchCiFileContent } from "@/client/features/work-items/api/work-items-api";
import { CI_FILES_STALE_MESSAGE } from "@/client/features/work-items/lib/ci-file-text";
import type { LoadedContent } from "@/client/features/work-items/lib/ci-files-loader";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import { createSingleFlight } from "@/client/lib/single-flight";

/**
 * CI のファイルの1つの中身と、それを読む関数を返す。
 *
 * 最初は loader が前もって読んだ中身(`initial`)を使う。押して読んだ中身は、フックが持つ。
 * 止めたコミットが替わっていたとき(`stale`)は、読み直してから、エラーのトーストで知らせる。
 * 通信かサーバーの失敗は、接続の失敗のトーストで知らせる。続けて押されても、1回だけ読む。
 *
 * @param input 作業項目、止めた実行、止めたコミット、パス、前もって読んだ中身と、読めたときに呼ぶ `onLoaded`。
 * @returns 今の中身 `content`、読む `load`、読んでいる間か `loading`、それが少し続いたか `pending`。
 */
export function useCiFileContent(input: {
  readonly itemId: string;
  readonly runId: string;
  readonly head: string;
  readonly path: string;
  readonly initial: LoadedContent | undefined;
  readonly onLoaded: () => void;
}) {
  const { itemId, runId, head, path, initial, onLoaded } = input;
  const router = useRouter();
  const [loaded, setLoaded] = useState<LoadedContent | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const pending = usePendingDelay(loading);
  const [flight] = useState(() => createSingleFlight<void>());

  const load = useCallback(() => {
    void flight(async () => {
      setLoading(true);
      const answer = await fetchCiFileContent(itemId, runId, path, head);
      if (answer.kind === "stale") {
        await router.invalidate().catch(() => undefined);
        notifyError(CI_FILES_STALE_MESSAGE);
      } else if (answer.kind === "failed") {
        notifyError(connectionFailureMessage(answer.reason));
      } else {
        setLoaded(answer);
        onLoaded();
      }
      setLoading(false);
    });
  }, [flight, itemId, runId, path, head, router, onLoaded]);

  return { content: loaded ?? initial, load, loading, pending };
}
