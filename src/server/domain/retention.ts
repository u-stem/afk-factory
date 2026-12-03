// 削除の印を付けた行を残す期間。定番のゴミ箱と同じく 30 日にする。
const DELETED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 完全に消す行の境目を返す。削除の時刻がこれ以前の行を消す。
 *
 * 作業項目とプロダクトの両方が使う。
 *
 * @param now 今の時刻。
 * @returns 今から 30 日前の時刻(UTC のミリ秒)。ちょうど 30 日前に消した行も、消す側に入る。
 */
export function purgeThreshold(now: Date): number {
  return now.getTime() - DELETED_RETENTION_MS;
}
