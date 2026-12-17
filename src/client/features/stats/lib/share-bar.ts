/** 内訳の棒1本の形。棒の長さは分母に対する割合で、細い溝が全体を表す。 */
export type ShareBar = {
  /** 溝に対する塗りの長さ(0 から 100)。丸めない。 */
  readonly percent: number;
  /** 分母があるか。ないとき、棒は描かず、高さだけを残す。 */
  readonly hasTotal: boolean;
};

/**
 * 内訳の棒の形を作る。
 *
 * @param part 内訳の1つの数。
 * @param total 内訳が分け合う全体の数。0 以下なら、棒を描かない。
 * @returns 棒の形。分子が分母より大きくても、塗りは溝の中に収める。
 */
export function shareBar(part: number, total: number): ShareBar {
  if (total <= 0) return { percent: 0, hasTotal: false };
  return {
    percent: Math.min(100, Math.max(0, (part / total) * 100)),
    hasTotal: true,
  };
}
