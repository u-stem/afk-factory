import { isOneOf } from "@/server/domain/is-one-of";
import { JST_OFFSET_MS } from "@/server/domain/metrics-series";

const DAY_MS = 24 * 60 * 60 * 1000;

// 削除の印を付けた行を残す期間。定番のゴミ箱と同じく30日にする。
const RETENTION_MS = 30 * DAY_MS;

/**
 * `CanceledWorkDays` の値の一覧。画面の選択肢の並びでもある。
 *
 * いちばん長い値は、削除したタスクを残す期間と同じにする。
 */
export const CANCELED_WORK_DAYS = [1, 3, 7, 14, 30] as const;

/** 利用者が中止した実行の worktree とブランチを残す日数。 */
export type CanceledWorkDays = (typeof CANCELED_WORK_DAYS)[number];

/**
 * 値が `CanceledWorkDays` かを答える。
 *
 * @param value 確かめる値。
 */
export function isCanceledWorkDays(value: unknown): value is CanceledWorkDays {
  return isOneOf(CANCELED_WORK_DAYS, value);
}

/** マイグレーションの前に取った DB の退避を、新しいものから残す数。 */
export const KEPT_DATABASE_BACKUPS = 20;

// 失敗の記録(内部エラーの件数と、サーバーの起動)を残す日数。1年前と比べられる長さにする。
const FAILURE_RETENTION_DAYS = 400;

/**
 * 完全に消す行の境目を返す。削除の時刻がこれ以前の行を消す。
 *
 * タスクとプロダクトの両方が使う。
 *
 * @param now 今の時刻。
 * @returns 今から30日前の時刻(UTC のミリ秒)。ちょうど30日前に消した行も、消す側に入る。
 */
export function purgeThreshold(now: Date): number {
  return now.getTime() - RETENTION_MS;
}

/**
 * 利用者が中止した実行の worktree とブランチを、片付けてよい境目を返す。中止の時刻がこれ以前のものを片付ける。
 *
 * 予定には中止の時刻だけを残し、境目は片付ける回ごとに決める。設定を変えたら、前に中止したものにも効かせるため。
 *
 * @param now 今の時刻。
 * @param days 残す日数。設定の `canceledWorkDays`。
 * @returns 今から `days` 日前の時刻(UTC のミリ秒)。
 */
export function canceledWorkThreshold(now: Date, days: number): number {
  return now.getTime() - days * DAY_MS;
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
