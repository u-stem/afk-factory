import { useCallback, useId, useMemo, useState } from "react";

/** 設計の中の、開閉する所。分ける案のサブタスクは順番(`order`)で、反証の反論の並びは `refutation` で、図解の下に畳む全文は `text` で指す。 */
export type DisclosureKey = number | "refutation" | "text";

/**
 * 設計の中の、分ける案のサブタスクの説明と、反証の反論の並びと、全文の開閉。
 *
 * - `isOpen`: 中身が開いているか
 * - `toggleOf`: 行を押したときに呼ぶ関数
 * - `bodyIdOf`: 中身の `id`。行のボタンの `aria-controls` が指す
 */
export type DesignDisclosure = {
  readonly isOpen: (key: DisclosureKey) => boolean;
  readonly toggleOf: (key: DisclosureKey) => () => void;
  readonly bodyIdOf: (key: DisclosureKey) => string;
};

/**
 * 設計の中の、分ける案のサブタスクの説明と、反証の反論の並びと、全文の開閉を持つ。初めは、どれも閉じている。
 *
 * 開閉の状態は、保存しない。門の画面が長くなりすぎないよう、読み直すたびに閉じた状態から始める。
 *
 * @returns 所ごとの開閉。
 */
export function useDesignDisclosure(): DesignDisclosure {
  const [opened, setOpened] = useState<ReadonlySet<DisclosureKey>>(
    () => new Set(),
  );
  const baseId = useId();
  const toggleOf = useCallback(
    (key: DisclosureKey) => () =>
      setOpened((current) => {
        const next = new Set(current);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );
  return useMemo(
    () => ({
      isOpen: (key) => opened.has(key),
      toggleOf,
      bodyIdOf: (key) => `${baseId}-design-${key}`,
    }),
    [opened, toggleOf, baseId],
  );
}
