import { useEffect, useRef } from "react";

import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { nextDoneLimit } from "@/client/features/work-items/lib/work-item-views";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";

/**
 * 終了のタブの「さらに表示」を押したときの動き。読み終えた描画で、足した最初の行のリンクへフォーカスを移す。
 *
 * @param items 今出している、終わった項目の一覧。
 * @param limit URL にある、読んだ件数。
 * @param onShowMore 読む件数を受け取って読み直す関数。
 * @returns `showMore` は、「さらに表示」を押したときに呼ぶ関数。
 *   `forget` は、読み終えるのを待つのをやめる関数。並べるものを切り替えると、頼んだ件数は届かないので、切り替えるときに呼ぶ。
 */
export function useDoneShowMore(
  items: readonly WorkItemSummary[],
  limit: number,
  onShowMore: (limit: number) => void,
): { showMore: () => void; forget: () => void } {
  // 「さらに表示」で足す最初の行の位置と、読む件数。読み終えた描画で、その行のリンクへフォーカスを移す。
  // 押したボタンは、続きがなくなると消えるので、キーボードで続きを読めるよう、足した行へ移す。
  // 読み終えたかは、URL の件数が届いたかで決める。移動の Promise が解決する時と、描画の時はそろわないため。
  const pending = useRef<{ index: number; limit: number }>(undefined);
  useEffect(() => {
    const wait = pending.current;
    if (wait === undefined || limit < wait.limit) return;
    pending.current = undefined;
    const item = items[wait.index];
    // 行が増えなかったとき(読む間に消されたときなど)は、ボタンが消えていれば、行き場を失ったフォーカスを見出しへ移す。
    if (item === undefined) {
      focusMainHeadingIfLost();
      return;
    }
    document
      .querySelector<HTMLElement>(
        `[data-work-item-link="${CSS.escape(item.id)}"]`,
      )
      ?.focus();
  }, [items, limit]);
  return {
    showMore: () => {
      // 読んでいる間に重ねて押しても、もう一度は読まない。
      if (pending.current !== undefined) return;
      const next = nextDoneLimit(limit);
      pending.current = { index: items.length, limit: next };
      onShowMore(next);
    },
    forget: () => {
      pending.current = undefined;
    },
  };
}
