import { useId, useState } from "react";

// 開いている理由。タスクを見て戻ったときに、開いたままにするため、画面を離れても覚えておく。ページを読み込み直すと忘れる。
let remembered: ReadonlySet<string> = new Set();

// 最後に押したタスクの、理由の行とタスクの組。同じタスクが、いくつもの理由の下に並ぶことがあるので、タスクだけでは、戻る先が決まらない。
let pressed: string | undefined;

const pressedKeyOf = (rowId: string, itemId: string) => `${rowId} ${itemId}`;

/**
 * 止まった理由の行の開閉と、タスクから戻る先。初めは、どれも閉じている。
 *
 * - `isOpen`: 中身が開いているか
 * - `toggleOf`: 行を押したときに呼ぶ関数
 * - `bodyIdOf`: 中身の `id`。行のボタンの `aria-controls` が指す
 * - `leaveBy`: 理由の行の下の、タスクを押したときに呼ぶ
 * - `returnsTo`: 最後に押したタスクか。戻ったときに、フォーカスを受ける
 */
type OpenReasons = {
  readonly isOpen: (rowId: string) => boolean;
  readonly toggleOf: (rowId: string) => () => void;
  readonly bodyIdOf: (rowId: string) => string;
  readonly leaveBy: (rowId: string, itemId: string) => void;
  readonly returnsTo: (rowId: string, itemId: string) => boolean;
};

/**
 * 止まった理由の行の開閉を持つ。画面を離れて戻っても、開いたままにする。
 *
 * @returns 行ごとの開閉と、戻る先。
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
    leaveBy: (rowId, itemId) => {
      pressed = pressedKeyOf(rowId, itemId);
    },
    returnsTo: (rowId, itemId) => pressed === pressedKeyOf(rowId, itemId),
  };
}
