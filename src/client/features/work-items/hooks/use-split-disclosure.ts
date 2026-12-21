import { useCallback, useId, useMemo, useState } from "react";

/**
 * 設計の分ける案の、子ごとの説明の開閉。子は、順番(`order`)で指す。
 *
 * - `isOpen`: 子の説明が開いているか
 * - `toggleOf`: 子の行を押したときに呼ぶ関数
 * - `bodyIdOf`: 子の説明の `id`。行のボタンの `aria-controls` が指す
 */
export type SplitDisclosure = {
  readonly isOpen: (order: number) => boolean;
  readonly toggleOf: (order: number) => () => void;
  readonly bodyIdOf: (order: number) => string;
};

/**
 * 設計の分ける案の、子ごとの説明の開閉を持つ。初めは、どの子も閉じている。
 *
 * 開閉の状態は、保存しない。門の画面が長くなりすぎないよう、読み直すたびに閉じた状態から始める。
 *
 * @returns 子ごとの開閉。
 */
export function useSplitDisclosure(): SplitDisclosure {
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set());
  const baseId = useId();
  const toggleOf = useCallback(
    (order: number) => () =>
      setOpened((current) => {
        const next = new Set(current);
        if (!next.delete(order)) next.add(order);
        return next;
      }),
    [],
  );
  return useMemo(
    () => ({
      isOpen: (order) => opened.has(order),
      toggleOf,
      bodyIdOf: (order) => `${baseId}-split-${order}`,
    }),
    [opened, toggleOf, baseId],
  );
}
