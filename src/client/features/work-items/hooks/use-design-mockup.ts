import { useCallback, useEffect, useState } from "react";

import { fetchDesignMockup } from "@/client/features/work-items/api/work-items-api";

/**
 * 画面の見本の読み込みの状態。
 *
 * - `loading`: 最初の読み込みの途中
 * - `failed`: 読めなかった。`reloading` は、読み直している途中か
 * - `ready`: 読めた
 */
type MockupLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reloading: boolean }
  | { readonly kind: "ready"; readonly html: string };

/**
 * 実行の設計に添えた、画面の見本の HTML を読む。
 *
 * 見本は書き換わらないので、読めたら、部品が外れるまで読み直さない。
 *
 * @param itemId 作業項目の ID。
 * @param runId 実行の ID。
 * @returns 読み込みの状態 `mockup` 、読めなかったときに読み直す `reload`、読み直しを頼んだことがあるか `reloaded`。
 */
export function useDesignMockup(itemId: string, runId: string) {
  const [mockup, setMockup] = useState<MockupLoad>({ kind: "loading" });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    void fetchDesignMockup(itemId, runId, abort.signal)
      .catch(() => undefined)
      .then((html) => {
        if (abort.signal.aborted) return;
        setMockup(
          html === undefined
            ? { kind: "failed", reloading: false }
            : { kind: "ready", html },
        );
      });
    return () => abort.abort();
  }, [itemId, runId, round]);

  const reload = useCallback(() => {
    setMockup({ kind: "failed", reloading: true });
    setRound((current) => current + 1);
  }, []);

  return { mockup, reload, reloaded: round > 0 };
}
