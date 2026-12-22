/**
 * npm の版の範囲(semver)を計算する port。
 *
 * 入出力はしない。範囲の読み方は外の道具(`Bun.semver`)に頼るので、内側の層では port を通す。
 * 読めない範囲は、合わないことと区別して undefined で返す。
 */
export type PackageRanges = {
  /**
   * 範囲が名指ししている、3つの数がそろった版を返す(`^5.0.1` なら `5.0.1`)。
   *
   * 上がない範囲(`>=`)、欠けた版、複数の範囲をつないだものは、名指ししていないので undefined。
   *
   * @param range 宣言した範囲。
   */
  named(range: string): string | undefined;
  /**
   * 範囲が始まる版の、いちばん大きいメジャーの数を返す。
   *
   * @param range 宣言した範囲。
   * @returns 始まりを読めなければ undefined。
   */
  major(range: string): number | undefined;
  /**
   * 版が範囲に入るか答える。
   *
   * @param range 範囲。
   * @param version 3つの数がそろった版。
   * @returns 範囲か版を読めなければ undefined。
   */
  includes(range: string, version: string): boolean | undefined;
  /**
   * 2つの範囲の両方に入る版がありうるか答える。
   *
   * @param a 1つめの範囲。
   * @param b 2つめの範囲。
   * @returns どちらかの始まりを読めなければ undefined。
   */
  overlaps(a: string, b: string): boolean | undefined;
};
