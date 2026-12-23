import { useCallback, useEffect, useState } from "react";

import { fetchRecording } from "@/client/features/work-items/api/work-items-api";

/**
 * 録画の読み込みの状態。
 *
 * - `loading`: 最初の読み込みの途中
 * - `failed`: 読めなかった。`reloading` は、読み直している途中か
 * - `ready`: 読めた。`url` は、`video` に渡す Blob の URL
 */
type RecordingVideo =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reloading: boolean }
  | { readonly kind: "ready"; readonly url: string };

/**
 * 実行の操作の録画を読み、再生に使う URL を返す。
 *
 * 部品が外れるか、録画が替わったら、読むのをやめ、URL を捨てる。録画の全体を、メモリに残さないため。
 *
 * @param itemId 作業項目の ID。
 * @param runId 実行の ID。
 * @param headSha 録ったコミット。同じ実行が別のコミットで録り直したとき、読み直すために使う。
 * @returns 読み込みの状態 `video`、読めなかったときに読み直す `reload`、読み直しを頼んだことがあるか `reloaded`。
 */
export function useRecordingVideo(
  itemId: string,
  runId: string,
  headSha: string,
) {
  const [video, setVideo] = useState<RecordingVideo>({ kind: "loading" });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    let url: string | undefined;
    void fetchRecording(itemId, runId, abort.signal)
      .catch(() => undefined)
      .then((blob) => {
        if (abort.signal.aborted) return;
        if (blob === undefined) {
          setVideo({ kind: "failed", reloading: false });
          return;
        }
        url = URL.createObjectURL(blob);
        setVideo({ kind: "ready", url });
      });
    return () => {
      abort.abort();
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [itemId, runId, headSha, round]);

  const reload = useCallback(() => {
    setVideo({ kind: "failed", reloading: true });
    setRound((current) => current + 1);
  }, []);

  return { video, reload, reloaded: round > 0 };
}
