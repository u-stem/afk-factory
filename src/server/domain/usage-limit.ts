/**
 * 利用の上限の知らせに解除の時刻がないとき、上限が続くとみなす長さ。
 *
 * 待ち続けると、着手しない間は新しい知らせも届かず、起こし直すまで止まり続けるため、少しの間だけ控える。
 */
export const UNKNOWN_RESET_WAIT_MS = 30 * 60 * 1000;

/**
 * 利用の上限が解けたとみなす時刻を決める。
 *
 * @param resetsAt 知らされた解除の時刻。知らされていなければ null。
 * @param reportedAt 上限に達したと知った時刻。
 * @returns 解除の時刻(UTC のミリ秒)。知らされていなければ、知った時刻から `UNKNOWN_RESET_WAIT_MS` の後。
 */
export function usageLimitEndMs(
  resetsAt: Date | null,
  reportedAt: Date,
): number {
  return resetsAt === null
    ? reportedAt.getTime() + UNKNOWN_RESET_WAIT_MS
    : resetsAt.getTime();
}

/**
 * まだ解けていない利用の上限のうち、一番遅い解除の時刻を返す。
 *
 * @param endsMs 上限ごとの解除の時刻(UTC のミリ秒)。
 * @param nowMs 今の時刻(UTC のミリ秒)。ちょうどこの時刻に解ける上限は、解けたとみなす。
 * @returns 今より後の時刻のうち一番遅いもの。解けていない上限がなければ null。
 */
export function activeUsageLimitEndMs(
  endsMs: readonly number[],
  nowMs: number,
): number | null {
  const active = endsMs.filter((end) => end > nowMs);
  return active.length === 0 ? null : Math.max(...active);
}
