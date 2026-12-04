const MINUTE_MS = 60 * 1000;

/**
 * 次の分の境目までの時間を返す。
 *
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 次の分の境目までのミリ秒。ちょうど境目なら、1分。
 */
export function msUntilNextMinute(now: number): number {
  return MINUTE_MS - (now % MINUTE_MS);
}
