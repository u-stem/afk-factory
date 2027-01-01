import { useId, useState } from "react";

// 開いている理由。タスクを見て戻ったときに、開いたままにするため、画面を離れても覚えておく。ページを読み込み直すと忘れる。
let remembered: ReadonlySet<string> = new Set();

/**
 * 止まった理由の行の開閉。初めは、どれも閉じている。
 *
 * - `isOpen`: 中身が開いているか
 * - `toggleOf`: 行を押したときに呼ぶ関数
 * - `bodyIdOf`: 中身の `id`。行のボタンの `aria-controls` が指す
 */
type OpenReasons = {
  readonly isOpen: (rowId: string) => boolean;
  readonly toggleOf: (rowId: string) => () => void;
  readonly bodyIdOf: (rowId: string) => string;
};

/**
 * 止まった理由の行の開閉を持つ。画面を離れて戻っても、開いたままにする。
 *
 * @returns 行ごとの開閉。
 */
export function useOpenReasons(): OpenReasons {
  const [opened, setOpened] = useState(remembered);
  const baseId = useId();
  return {
    isOpen: (rowId) => opened.has(rowId),
    toggleOf: (rowId) => () => {
      const next = new Set(opened);
      if (!next.delete(rowId)) next.add(rowId);
      remembered = next;
      setOpened(next);
    },
    bodyIdOf: (rowId) => `${baseId}-${rowId}`,
  };
}
