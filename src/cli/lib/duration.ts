/**
 * 経った時間と金額の書き方。`src/client/lib/duration.ts` の写しで、食い違わないことは `duration.small.test.ts` が確かめる。
 */

const MINUTE_MS = 60_000;

/**
 * 経った時間を、分の単位で書く(`12 分`、`1 時間 5 分`)。秒は切り捨てる。
 *
 * @param ms 経った時間(ミリ秒)。時計のずれで負になっても、1分未満として書く。
 * @returns 書いた文字列。1分未満は `1 分未満`、ちょうどの時間は `1 時間`。
 */
export function formatMinutes(ms: number): string {
  const minutes = Math.floor(ms / MINUTE_MS);
  if (minutes < 1) return "1 分未満";
  if (minutes < 60) return `${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 時間` : `${hours} 時間 ${rest} 分`;
}

/**
 * 金額を、ドルの小数2桁で書く(`$1.23`)。
 *
 * @param amount 金額(米ドル)。
 * @returns 書いた文字列。
 */
export function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}
