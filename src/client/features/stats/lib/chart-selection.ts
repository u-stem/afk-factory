/** キーを押した後の、選んでいる区切り。`handled` は、キーをグラフが受け取ったか(受け取ったら、呼ぶ側が既定の動きを止める)。 */
export type KeyResult = {
  readonly handled: boolean;
  readonly selected: number | undefined;
};

/**
 * グラフの上でキーを押したときの、選んでいる区切りを決める。
 *
 * - 左右の矢印: 隣の区切りへ移る。端では動かない。何も選んでいなければ、右は最初、左は最後を選ぶ
 * - Home と End: 最初と最後の区切りを選ぶ
 * - Escape: 選びを外す。何も選んでいなければ、受け取らない(ほかの部品が Escape を使えるように)
 *
 * @param selected 選んでいる区切りの位置。何も選んでいなければ undefined。
 * @param key 押したキー(`KeyboardEvent` の `key`)。
 * @param count 区切りの数。
 * @returns キーを受け取ったかと、そのあとの選び。
 */
export function selectionAfterKey(
  selected: number | undefined,
  key: string,
  count: number,
): KeyResult {
  const unhandled = { handled: false, selected };
  if (count === 0) return unhandled;
  const last = count - 1;
  switch (key) {
    case "ArrowRight":
      return {
        handled: true,
        selected: selected === undefined ? 0 : Math.min(selected + 1, last),
      };
    case "ArrowLeft":
      return {
        handled: true,
        selected: selected === undefined ? last : Math.max(selected - 1, 0),
      };
    case "Home":
      return { handled: true, selected: 0 };
    case "End":
      return { handled: true, selected: last };
    case "Escape":
      return selected === undefined
        ? unhandled
        : { handled: true, selected: undefined };
    default:
      return unhandled;
  }
}

/**
 * 区切りの枠に付けた印(`data-slot-index`)の文字を、区切りの位置として読む。
 *
 * @param value 印の値。印のない要素では undefined。
 * @param count 区切りの数。
 * @returns 区切りの位置。読めない値と、範囲の外は undefined。
 */
export function slotIndexOf(
  value: string | undefined,
  count: number,
): number | undefined {
  const index = Number(value);
  return value !== undefined &&
    Number.isInteger(index) &&
    index >= 0 &&
    index < count
    ? index
    : undefined;
}
