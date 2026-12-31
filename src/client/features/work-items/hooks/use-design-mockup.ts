import { useCallback, useEffect, useState } from "react";

import { fetchDesignMockup } from "@/client/features/work-items/api/work-items-api";
import { mockupDocument } from "@/client/features/work-items/lib/mockup-document";
import { sanitizeMockup } from "@/client/features/work-items/lib/sanitize-mockup";

/**
 * 画面のモックアップの読み込みの状態。
 *
 * - `loading`: 最初の読み込みの途中
 * - `failed`: 読めなかった。`reloading` は、読み直している途中か
 * - `ready`: 読めた。`document` は、枠の `srcdoc` に渡す、隔離した文書
 */
type MockupLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reloading: boolean }
  | { readonly kind: "ready"; readonly document: string };

/**
 * 実行の設計に添えた、画面のモックアップを読み、枠に渡す文書にする。
 *
 * 読めたら、部品が外れるまで読み直さない。見本の版が替わったら、使う側が、部品を作り直す(`design-mockup-view.tsx` の `key`)。
 *
 * @param itemId タスクの ID。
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
            : { kind: "ready", document: mockupDocument(sanitizeMockup(html)) },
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
