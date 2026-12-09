// 週の枠の名前の頭。モデルごとの枠は、この後ろにモデルの名前が続くと考えるが、名前は確かめていない。
const WEEKLY_PREFIX = "seven_day";

/**
 * 利用の枠の名前を、画面と CLI に出す呼び名にする。
 *
 * 呼び名は、`five_hour` を「5時間の枠」、`seven_day` を「週の枠」、`seven_day_<x>` を「週の枠（<x>）」とする。
 * ほかの名前は、確かめていないので、そのまま出す。
 *
 * @param key claude が付けた枠の名前。
 * @returns 呼び名。
 */
export function usageWindowLabel(key: string): string {
  if (key === "five_hour") return "5時間の枠";
  if (key === WEEKLY_PREFIX) return "週の枠";
  const prefix = `${WEEKLY_PREFIX}_`;
  if (key.startsWith(prefix) && key.length > prefix.length) {
    return `週の枠（${key.slice(prefix.length)}）`;
  }
  return key;
}
