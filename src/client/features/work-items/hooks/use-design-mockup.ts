import { useCallback, useEffect, useState } from "react";

import {
  fetchDesignMockup,
  fetchScreenshotMockup,
} from "@/client/features/work-items/api/work-items-api";
import { mockupDocument } from "@/client/features/work-items/lib/mockup-document";
import type {
  MockupPlace,
  MockupPlaceGroup,
} from "@/client/features/work-items/lib/mockup-places";
import {
  numberMockup,
  sanitizeMockup,
} from "@/client/features/work-items/lib/sanitize-mockup";

/**
 * 画面のモックアップの読み込みの状態。
 *
 * - `loading`: 最初の読み込みの途中
 * - `failed`: 読めなかった。`reloading` は、読み直している途中か
 * - `ready`: 読めた。`document` は、枠の `srcdoc` に渡す、隔離した文書
 */
type MockupLoad<Shown = MockupDocument> =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reloading: boolean }
  | ({ readonly kind: "ready" } & Shown);

type MockupDocument = { readonly document: string };

type NumberedMockup = MockupDocument & {
  readonly places: readonly MockupPlace[];
  readonly groups: readonly MockupPlaceGroup[];
};

/** 画像と並べるモックアップの読み込みの状態。`gone` は、もう残っていないこと(404)。読み直しても読めない。 */
export type ComparedMockupLoad<Shown = MockupDocument> =
  MockupLoad<Shown> | { readonly kind: "gone" };

function plainMockup(html: string): MockupDocument {
  return { document: mockupDocument(sanitizeMockup(html)) };
}

function numberedMockup(html: string): NumberedMockup {
  const { html: marked, ...found } = numberMockup(sanitizeMockup(html));
  return { document: mockupDocument(marked, true), ...found };
}

// 見本を読み、枠に渡す文書にする。`fetchHtml` と `show` は、部品がある間、同じ関数であること。見本がないことは `gone` で、読めなかったことと分ける。
function useMockup<Shown>(
  fetchHtml: (signal: AbortSignal) => Promise<string | undefined>,
  show: (html: string) => Shown,
) {
  const [mockup, setMockup] = useState<ComparedMockupLoad<Shown>>({
    kind: "loading",
  });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    void fetchHtml(abort.signal)
      .then((html): ComparedMockupLoad<Shown> =>
        html === undefined
          ? { kind: "gone" }
          : { kind: "ready", ...show(html) },
      )
      .catch((): ComparedMockupLoad<Shown> => ({
        kind: "failed",
        reloading: false,
      }))
      .then((loaded) => {
        if (!abort.signal.aborted) setMockup(loaded);
      });
    return () => abort.abort();
  }, [fetchHtml, show, round]);

  const reload = useCallback(() => {
    setMockup({ kind: "failed", reloading: true });
    setRound((current) => current + 1);
  }, []);

  return { mockup, reload, reloaded: round > 0 };
}

// 実行の設計の見本を読む。見本がないことも、読めなかったこととして返す。
function useMockupOfDesign<Shown>(
  itemId: string,
  runId: string,
  show: (html: string) => Shown,
) {
  const fetchHtml = useCallback(
    (signal: AbortSignal) => fetchDesignMockup(itemId, runId, signal),
    [itemId, runId],
  );
  const { mockup, ...rest } = useMockup(fetchHtml, show);
  const shown: MockupLoad<Shown> =
    mockup.kind === "gone" ? { kind: "failed", reloading: false } : mockup;
  return { mockup: shown, ...rest };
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
  return useMockupOfDesign(itemId, runId, plainMockup);
}

/**
 * 直しを頼むダイアログに出す、番号付きの画面のモックアップを読む。
 *
 * @param itemId タスクの ID。
 * @param runId 実行の ID。
 * @returns `useDesignMockup` と同じもの。読めた状態は、番号の順の場所 `places` と、それを見出しごとに分けた `groups` も持つ。番号を振る要素がなければ、空である。
 */
export function useNumberedMockup(itemId: string, runId: string) {
  return useMockupOfDesign(itemId, runId, numberedMockup);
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
  return useMockup(fetchHtml, plainMockup);
}
