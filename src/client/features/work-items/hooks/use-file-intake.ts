import { useEffect, useRef, useState } from "react";

import { pastedFiles } from "@/client/features/work-items/lib/image-file";

// ファイルを運んでいるか。文や画面の部品を運ぶ動きには、触れない。
function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

/**
 * ダイアログが開いている間、貼り付けたファイルと、落としたファイルを受ける。
 *
 * ダイアログの外で落としても受ける。受けないと、ブラウザがそのファイルを開いて画面を離れ、付けた画像が消えるため。
 * 文の貼り付けと、文を運ぶ動きは妨げない。
 *
 * @param open ダイアログが開いているか。
 * @param onFiles 受けたファイルを渡す関数。
 * @returns ファイルを、画面の上に運んでいる途中か。
 */
export function useFileIntake(
  open: boolean,
  onFiles: (files: readonly File[]) => void,
): boolean {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(onFiles);
  latest.current = onFiles;

  useEffect(() => {
    if (!open) return;
    const listeners = new AbortController();
    const { signal } = listeners;
    window.addEventListener(
      "paste",
      (event) => {
        const data = event.clipboardData;
        if (data === null) return;
        const files = pastedFiles(data.getData("text/plain"), [...data.files]);
        if (files.length === 0) return;
        event.preventDefault();
        latest.current(files);
      },
      { signal },
    );
    window.addEventListener(
      "dragover",
      (event) => {
        if (!carriesFiles(event)) return;
        // 止めないと、落としたときに、ブラウザがファイルを開く。
        event.preventDefault();
        setDragging(true);
      },
      { signal },
    );
    window.addEventListener(
      "dragleave",
      (event) => {
        // 要素の間を移っただけのときは、移った先がある。
        if (event.relatedTarget === null) setDragging(false);
      },
      { signal },
    );
    window.addEventListener(
      "drop",
      (event) => {
        setDragging(false);
        if (!carriesFiles(event)) return;
        event.preventDefault();
        latest.current([...(event.dataTransfer?.files ?? [])]);
      },
      { signal },
    );
    return () => {
      listeners.abort();
      setDragging(false);
    };
  }, [open]);

  return dragging;
}
