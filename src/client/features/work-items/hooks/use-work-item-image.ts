import { useCallback, useEffect, useState } from "react";

import {
  fetchScreenshot,
  fetchWorkItemImage,
} from "@/client/features/work-items/api/work-items-api";
import type { ScreenshotWidth } from "@/client/features/work-items/lib/run-screenshots";

/**
 * 画像の読み込みの状態。
 *
 * - `loading`: 最初の読み込みの途中
 * - `failed`: 読めなかったか、描けなかった。`reloading` は、読み直している途中か
 * - `ready`: 読めた。`url` は、`img` に渡す Blob の URL
 */
export type ImageLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reloading: boolean }
  | { readonly kind: "ready"; readonly url: string };

type FetchImage = (signal: AbortSignal) => Promise<Blob | undefined>;

// どの画像を読んだ状態か(`fetchImage`)を、状態と一緒に持つ。画像が替わったら、前の画像と、前の画像を読み直した回数を使わないため。
type Held = {
  readonly fetchImage: FetchImage | undefined;
  readonly image: ImageLoad;
  readonly round: number;
};

// 画像を読み、表示に使う URL を返す。`fetchImage` は、画像が同じ間、同じ関数であること。undefined なら、読まない。
// 部品が外れるか、画像が替わったら、読むのをやめ、URL を捨てる。画像の全体を、メモリに残さないため。
function useImage(fetchImage: FetchImage | undefined) {
  const first: Held = { fetchImage, image: { kind: "loading" }, round: 0 };
  const [held, setHeld] = useState(first);
  const { image, round } = held.fetchImage === fetchImage ? held : first;

  const fail = useCallback(
    () =>
      setHeld({
        fetchImage,
        image: { kind: "failed", reloading: false },
        round,
      }),
    [fetchImage, round],
  );

  useEffect(() => {
    if (fetchImage === undefined) return undefined;
    const abort = new AbortController();
    let url: string | undefined;
    void fetchImage(abort.signal)
      .catch(() => undefined)
      .then((blob) => {
        if (abort.signal.aborted) return;
        if (blob === undefined) {
          fail();
          return;
        }
        url = URL.createObjectURL(blob);
        setHeld({ fetchImage, image: { kind: "ready", url }, round });
      });
    return () => {
      abort.abort();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [fetchImage, round, fail]);

  const reload = useCallback(
    () =>
      setHeld({
        fetchImage,
        image: { kind: "failed", reloading: true },
        round: round + 1,
      }),
    [fetchImage, round],
  );

  return { image, reload, reloaded: round > 0, fail };
}

/**
 * タスクに付けた画像を読み、表示に使う URL を返す。
 *
 * 部品が外れたら、読むのをやめ、URL を捨てる。画像の全体を、メモリに残さないため。
 *
 * @param itemId タスクの ID。
 * @param imageId 画像の ID。画像は書き換わらないので、ID が同じなら読み直さない。
 * @returns 読み込みの状態 `image`、読めなかったときに読み直す `reload`、読み直しを頼んだことがあるか `reloaded`、
 *   読めた中身をブラウザが描けなかったときに呼ぶ `fail`。
 */
export function useWorkItemImage(itemId: string, imageId: string) {
  const fetchImage = useCallback(
    (signal: AbortSignal) => fetchWorkItemImage(itemId, imageId, signal),
    [itemId, imageId],
  );
  return useImage(fetchImage);
}

/**
 * 実装した画面を撮った画像を1枚読み、表示に使う URL を返す。
 *
 * 選んだ画像だけを読む。画面か幅を選び直したら、前の画像を捨てて、読むところから始める。
 *
 * @param itemId タスクの ID。
 * @param runId 撮った実行の ID。
 * @param screen 画面の番号。1 から始まる。
 * @param width 幅。
 * @param captured 記録に、この画像があるか。なければ、読まない。
 * @returns `useWorkItemImage` と同じもの。
 */
export function useScreenshot(
  itemId: string,
  runId: string,
  screen: number,
  width: ScreenshotWidth,
  captured: boolean,
) {
  const fetchImage = useCallback(
    (signal: AbortSignal) =>
      fetchScreenshot(itemId, runId, screen, width, signal),
    [itemId, runId, screen, width],
  );
  return useImage(captured ? fetchImage : undefined);
}
