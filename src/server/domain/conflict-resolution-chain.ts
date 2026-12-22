/** 衝突の解消だけを頼まれた修正の実行が、PR の先頭を進めた記録。 */
export type ConflictResolution = {
  /** 実行を始めたときの、PR の先頭のコミット。 */
  readonly headSha: string;
  /** 実行が push した、マージのコミット。 */
  readonly pushedSha: string;
};

/**
 * 起点のコミットから今の先頭までが、ファクトリーの衝突の解消だけでつながるかを答える。
 *
 * 記録を、起点から順にたどる。起点と今の先頭が同じなら、記録がなくても真である。
 * 人が push したコミットか、記録のないコミットが間にあれば、SHA がつながらないので、偽になる。
 * 同じ先頭から違うコミットへ分かれるときと、循環するときも、どの順に進んだかを言えないので、偽にする。
 *
 * @param from 起点のコミット。
 * @param to 今の先頭のコミット。
 * @param resolutions 同じ PR の、衝突の解消の記録。並びは問わない。
 */
export function isLinkedByConflictResolutions(
  from: string,
  to: string,
  resolutions: readonly ConflictResolution[],
): boolean {
  const visited = new Set<string>();
  let current = from;
  while (current !== to) {
    if (visited.has(current)) return false;
    visited.add(current);
    const next = new Set(
      resolutions
        .filter(({ headSha }) => headSha === current)
        .map(({ pushedSha }) => pushedSha),
    );
    const [only] = next;
    if (only === undefined || next.size > 1) return false;
    current = only;
  }
  return true;
}
