import type { WorkItemStatus } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";

/**
 * サーバーが受ける、いちばん先の開始日時までの日数。
 *
 * サーバーの `START_AFTER_MAX_AHEAD_MS`(src/server/domain/start-after.ts)と揃える。層の向きで import できないので、揃っているかをテストで確かめる。
 */
export const START_AFTER_MAX_DAYS = 366;

/**
 * 開始日時が効く状態かを答える。着手待ちと保留の間だけ、これから始まるので効き、値も変えられる。
 *
 * 分け方は、サーバーの `locksPreStartFields`(src/server/domain/work-item.ts)と揃える。層の向きで import できないので、揃っているかをテストで確かめる。
 *
 * @param status 作業項目の状態。
 */
export function takesStartAfter(status: WorkItemStatus): boolean {
  return status === "todo" || status === "on_hold";
}

/**
 * まだ始まっていない項目(着手待ちと保留)の、開始日時がまだ来ていないかを答える。
 *
 * 開始日時ちょうどは、来たものとして扱う。比べ方は、サーバーの `waitsForStartAfter`(src/server/domain/start-after.ts)と揃える。
 *
 * @param item 作業項目の状態と、開始日時(ISO 8601)。古いサーバーの応答には、開始日時の欄がない。待たないことと同じに扱う。
 * @param now 今の時刻(エポックからのミリ秒)。
 */
export function waitsForStart(
  item: {
    readonly status: WorkItemStatus;
    readonly startAfter?: string | null | undefined;
  },
  now: number,
): boolean {
  return (
    takesStartAfter(item.status) &&
    item.startAfter != null &&
    Date.parse(item.startAfter) > now
  );
}

/**
 * 開始日時を待つことを言う文を作る(`12月24日 17:00 から`)。
 *
 * まだ始まっていない項目(着手待ちと保留)の、これから来る開始日時だけを言う。過ぎた開始日時は、着手に影響しないため。
 *
 * @param item 作業項目の状態と、開始日時(ISO 8601)。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 文。言うことがなければ undefined。
 */
export function startAfterText(
  item: {
    readonly status: WorkItemStatus;
    readonly startAfter?: string | null | undefined;
  },
  now: number,
  timeZone?: string,
): string | undefined {
  if (item.startAfter == null || !waitsForStart(item, now)) return undefined;
  return `${formatDateTime(new Date(item.startAfter), new Date(now), timeZone)} から`;
}
