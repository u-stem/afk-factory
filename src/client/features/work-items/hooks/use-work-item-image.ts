import { useCallback, useEffect, useState } from "react";

import { fetchWorkItemImage } from "@/client/features/work-items/api/work-items-api";

/**
 * 画像の読み込みの状態。
 *
 * - `loading`: 最初の読み込みの途中
 * - `failed`: 読めなかったか、描けなかった。`reloading` は、読み直している途中か
 * - `ready`: 読めた。`url` は、`img` に渡す Blob の URL
 */
type ImageLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reloading: boolean }
  | { readonly kind: "ready"; readonly url: string };

/**
 * 作業項目に付けた画像を読み、表示に使う URL を返す。
 *
 * 部品が外れたら、読むのをやめ、URL を捨てる。画像の全体を、メモリに残さないため。
 *
 * @param itemId 作業項目の ID。
 * @param imageId 画像の ID。画像は書き換わらないので、ID が同じなら読み直さない。
 * @returns 読み込みの状態 `image`、読めなかったときに読み直す `reload`、読み直しを頼んだことがあるか `reloaded`、
 *   読めた中身をブラウザが描けなかったときに呼ぶ `fail`。
 */
export function useWorkItemImage(itemId: string, imageId: string) {
  const [image, setImage] = useState<ImageLoad>({ kind: "loading" });
  const [round, setRound] = useState(0);

  const fail = useCallback(
    () => setImage({ kind: "failed", reloading: false }),
    [],
  );

  useEffect(() => {
    const abort = new AbortController();
    let url: string | undefined;
    void fetchWorkItemImage(itemId, imageId, abort.signal)
      .catch(() => undefined)
      .then((blob) => {
        if (abort.signal.aborted) return;
        if (blob === undefined) {
          fail();
          return;
        }
        url = URL.createObjectURL(blob);
        setImage({ kind: "ready", url });
      });
    return () => {
      abort.abort();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [itemId, imageId, round, fail]);

  const reload = useCallback(() => {
    setImage({ kind: "failed", reloading: true });
    setRound((current) => current + 1);
  }, []);

  return { image, reload, reloaded: round > 0, fail };
}
