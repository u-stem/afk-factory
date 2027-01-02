// 週の枠の名前の頭。モデルごとの枠は、この後ろにモデルの名前が続くと考えるが、名前は確かめていない。
const WEEKLY_PREFIX = "seven_day";

// codex の枠の名前の頭。後ろは、claude の枠と同じ名前である。
const CODEX_PREFIX = "codex_";

/**
 * 枠が、codex の枠かを答える。違えば、claude の枠である。
 *
 * @param key 枠の名前。
 */
export function isCodexWindow(key: string): boolean {
  return key.startsWith(CODEX_PREFIX);
}

/**
 * 枠が、5時間の枠かを答える。
 *
 * サーバーの `usageWindowKind` と同じ決め方である(`usage-server-parity.small.test.ts` が突き合わせる)。
 *
 * @param key 枠の名前。
 */
export function isFiveHourWindow(key: string): boolean {
  return key === "five_hour" || key === `${CODEX_PREFIX}five_hour`;
}

/**
 * 利用の枠の名前を、画面と CLI に出す呼び名にする。
 *
 * 呼び名は、`five_hour` を「5時間の枠」、`seven_day` を「週の枠」、`seven_day_<x>` を「週の枠（<x>）」とする。
 * codex の枠(`codex_<x>`)は、同じ呼び名の前に「Codex の」を付ける。知らない長さの枠は「Codex の別の枠」とする。
 * ほかの名前は、確かめていないので、そのまま出す。
 *
 * @param key 枠の名前。
 * @returns 呼び名。
 */
export function usageWindowLabel(key: string): string {
  if (isCodexWindow(key)) {
    const name = key.slice(CODEX_PREFIX.length);
    const label = usageWindowLabel(name);
    return `Codex の${label === name ? "別の枠" : label}`;
  }
  if (key === "five_hour") return "5時間の枠";
  if (key === WEEKLY_PREFIX) return "週の枠";
  const prefix = `${WEEKLY_PREFIX}_`;
  if (key.startsWith(prefix) && key.length > prefix.length) {
    return `週の枠（${key.slice(prefix.length)}）`;
  }
  return key;
}
