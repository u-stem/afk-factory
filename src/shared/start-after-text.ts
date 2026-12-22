import type { WorkItemSummary } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";

/**
 * 開始日時を待つことを言う文を作る(`12月24日 17:00 から`)。
 *
 * まだ始まっていない項目(待機中と保留)の、これから来る開始日時だけを言う。過ぎた開始日時は、着手に影響しないため。
 *
 * @param item 作業項目の状態と、開始日時(ISO 8601)。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 文。言うことがなければ undefined。
 */
export function startAfterText(
  item: Pick<WorkItemSummary, "status" | "startAfter">,
  now: number,
  timeZone?: string,
): string | undefined {
  if (item.status !== "todo" && item.status !== "on_hold") return undefined;
  // 古いサーバーの応答には、この欄がない。待たないことと同じに扱う。
  if (item.startAfter == null) return undefined;
  const at = new Date(item.startAfter);
  if (at.getTime() <= now) return undefined;
  return `${formatDateTime(at, new Date(now), timeZone)} から`;
}
