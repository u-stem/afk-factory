import { JST_OFFSET_MS } from "@/server/domain/metrics-series";

const DAY_MS = 24 * 60 * 60 * 1000;

// 削除の印を付けた行と、利用者が中止した実行の作業のフォルダを残す期間。定番のゴミ箱と同じく30日にする。
const RETENTION_MS = 30 * DAY_MS;

// 失敗の記録(内部エラーの件数と、サーバーの起動)を残す日数。1年前と比べられる長さにする。
const FAILURE_RETENTION_DAYS = 400;

/**
 * 完全に消す行の境目を返す。削除の時刻がこれ以前の行を消す。
 *
 * 作業項目とプロダクトの両方が使う。
 *
 * @param now 今の時刻。
 * @returns 今から30日前の時刻(UTC のミリ秒)。ちょうど30日前に消した行も、消す側に入る。
 */
export function purgeThreshold(now: Date): number {
  return now.getTime() - RETENTION_MS;
}

/**
 * 利用者が中止した実行の worktree とブランチを、片付けてよくなる時刻を返す。
 *
 * 期間は、作業項目の削除を完全に消すまでと同じにする。
 *
 * @param canceledAt 中止した時刻。
 * @returns 中止から30日後の時刻(UTC のミリ秒)。
 */
export function canceledCleanupDueMs(canceledAt: Date): number {
  return canceledAt.getTime() + RETENTION_MS;
}

/**
 * 失敗の記録を消す境目を返す。これより前に始まった区切りと、これより前の起動を消す。
 *
 * 期間の数字は日本時間の暦日で切るので、境目も日の始まりに揃える。日の途中で切ると、残った日の件数が欠けるため。
 *
 * @param now 今の時刻。
 * @returns 今日から400日前の、日本時間の0時。UTC のミリ秒。
 */
export function failurePurgeThreshold(now: Date): number {
  const today = Math.floor((now.getTime() + JST_OFFSET_MS) / DAY_MS);
  return (today - FAILURE_RETENTION_DAYS) * DAY_MS - JST_OFFSET_MS;
}
