/**
 * 同意を延ばしてよい修正の実行が、PR の先頭を進めた記録。
 *
 * 修正の後の再レビューでは、衝突の解消だけを頼まれた実行の記録である(`RunRepository.listConflictResolutions`)。
 * ラベルで始まるレビューでは、ほかの修正の実行の記録も含む(`consentedRevisionPushes`)。
 */
export type ConflictResolution = {
  /** 実行を始めたときの、PR の先頭のコミット。 */
  readonly headSha: string;
  /** 実行が push したコミット。衝突の解消だけの実行では、マージのコミットである。 */
  readonly pushedSha: string;
};

/**
 * 起点のコミットから今の先頭までが、渡した記録の push だけでつながるかを答える。
 *
 * 記録を、起点から順にたどる。起点と今の先頭が同じなら、記録がなくても真である。
 * 人が push したコミットか、記録のないコミットが間にあれば、SHA がつながらないので、偽になる。
 * 同じ先頭から違うコミットへ分かれるときと、循環するときも、どの順に進んだかを言えないので、偽にする。
 *
 * @param from 起点のコミット。
 * @param to 今の先頭のコミット。
 * @param resolutions 同じ PR の、同意を延ばしてよい push の記録。どの実行を数えるかは、呼ぶ側が決める。並びは問わない。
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
