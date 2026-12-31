import { useCallback, useEffect, useState } from "react";

import {
  fetchDesignMockup,
  fetchScreenshotMockup,
} from "@/client/features/work-items/api/work-items-api";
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

/** 画像と並べるモックアップの読み込みの状態。`gone` は、もう残っていないこと(404)。読み直しても読めない。 */
export type ComparedMockupLoad = MockupLoad | { readonly kind: "gone" };

// 見本を読み、枠に渡す文書にする。`fetchHtml` は、部品がある間、同じ関数であること。見本がないことは `gone` で、読めなかったことと分ける。
function useMockup(
  fetchHtml: (signal: AbortSignal) => Promise<string | undefined>,
) {
  const [mockup, setMockup] = useState<ComparedMockupLoad>({ kind: "loading" });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    void fetchHtml(abort.signal)
      .then((html): ComparedMockupLoad =>
        html === undefined
          ? { kind: "gone" }
          : { kind: "ready", document: mockupDocument(sanitizeMockup(html)) },
      )
      .catch((): ComparedMockupLoad => ({ kind: "failed", reloading: false }))
      .then((loaded) => {
        if (!abort.signal.aborted) setMockup(loaded);
      });
    return () => abort.abort();
  }, [fetchHtml, round]);

  const reload = useCallback(() => {
    setMockup({ kind: "failed", reloading: true });
    setRound((current) => current + 1);
  }, []);

  return { mockup, reload, reloaded: round > 0 };
}

/**
 * 実行の設計に添えた、画面のモックアップを読み、枠に渡す文書にする。
 *
 * 読めたら、部品が外れるまで読み直さない。見本の版が替わったら、使う側が、部品を作り直す(`design-mockup-view.tsx` の `key`)。
 * 見本がないことも、読めなかったこととして返す。
 *
 * @param itemId タスクの ID。
 * @param runId 実行の ID。
 * @returns 読み込みの状態 `mockup` 、読めなかったときに読み直す `reload`、読み直しを頼んだことがあるか `reloaded`。
 */
export function useDesignMockup(itemId: string, runId: string) {
  const fetchHtml = useCallback(
    (signal: AbortSignal) => fetchDesignMockup(itemId, runId, signal),
    [itemId, runId],
  );
  const { mockup, ...rest } = useMockup(fetchHtml);
  const shown: MockupLoad =
    mockup.kind === "gone" ? { kind: "failed", reloading: false } : mockup;
  return { mockup: shown, ...rest };
}

/**
 * 実装した画面の画像と並べる、モックアップを読み、枠に渡す文書にする。
 *
 * @param itemId タスクの ID。
 * @param runId 撮った実行の ID。
 * @returns `useDesignMockup` と同じもの。ただし、もう残っていないモックアップは `gone` で返す。
 */
export function useScreenshotMockup(itemId: string, runId: string) {
  const fetchHtml = useCallback(
    (signal: AbortSignal) => fetchScreenshotMockup(itemId, runId, signal),
    [itemId, runId],
  );
  return useMockup(fetchHtml);
}
