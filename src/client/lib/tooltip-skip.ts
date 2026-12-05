/**
 * ツールチップを待たずに出してよいかを持つ。1つ出たあとに隣へ動かしたとき、待たずに出すために使う。
 *
 * 出ているツールチップがある間と、最後の1つが隠れてから少しの間(`schedule` に任せる)は、待たずに出してよい。
 * 見えたものと隠れたものだけを数える。出さない状態の間に開いたものは、呼ぶ側が数えない。
 * 隠れたことは、呼ぶ側が、閉じたとき、出さない状態になったとき、外れたときのどれでも知らせる。
 * Radix の Provider の同じ仕組みは、外れたときに閉じたことを知らせないので、代わりにこれを使う。
 *
 * @param schedule 少しの間の後に `callback` を呼ぶよう予約し、取り消す関数を返す関数。
 * @returns `skips` は今待たずに出してよいか、`shown` と `hidden` はツールチップが見えたことと隠れたことを知らせる関数、
 *   `subscribe` は `skips` が変わったときに呼ぶ関数を足し、外す関数を返す。
 *   `shown` と `hidden` には、ツールチップを見分ける値を渡す。同じ値を何度渡してもよい。
 */
export function createTooltipSkip(
  schedule: (callback: () => void) => () => void,
) {
  const shownIds = new Set<string>();
  const listeners = new Set<() => void>();
  let skipping = false;
  let cancelEnd: (() => void) | undefined;

  const set = (next: boolean) => {
    if (next === skipping) return;
    skipping = next;
    for (const listener of listeners) listener();
  };

  return {
    skips: () => skipping,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    shown: (id: string) => {
      cancelEnd?.();
      cancelEnd = undefined;
      shownIds.add(id);
      set(true);
    },
    hidden: (id: string) => {
      if (!shownIds.delete(id) || shownIds.size > 0) return;
      cancelEnd = schedule(() => {
        cancelEnd = undefined;
        set(false);
      });
    },
  };
}
