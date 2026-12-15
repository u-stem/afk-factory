import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { formatReleaseTime } from "@/shared/date-format";

/**
 * 確認待ちの項目の「PR」の下に出す、次に状態を確かめる時刻の文を決める。
 *
 * サーバーは、一定の間隔(`PULL_REQUEST_INTERVAL_MS`)ごとに PR の状態(マージされたか、閉じられたか)を確かめる。次の時刻は、確認待ちの項目だけが待っている。
 * ほかの状態の項目には、確かめる時刻を出さない。一覧の行にも出さない。同じ時刻が、どの行にも並ぶため。
 *
 * @param status 項目の状態。
 * @param nextCheckAt ファクトリーの状態の `nextPullRequestCheckAt`(ISO 8601)。ファクトリーが読めていないか、まだ時刻を知らなければ null か undefined。
 * @param now 今の時刻。今日かどうかの判断に使う。
 * @param timeZone 書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 文。出さないときは undefined。
 */
export function nextPullRequestCheckText(
  status: WorkItemStatus,
  nextCheckAt: string | null | undefined,
  now: Date,
  timeZone?: string,
): string | undefined {
  if (status !== "in_review" || nextCheckAt == null) return undefined;
  return `${formatReleaseTime(new Date(nextCheckAt), now, timeZone)} に状態を取得`;
}
