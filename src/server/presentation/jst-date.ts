import type { MetricsPeriod } from "@/server/domain/metrics";

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `YYYY-MM-DD` の日付を、JST のその日の 0 時の時刻にする。
 *
 * 暦にない日付(2 月 30 日など)は断る。`Date.UTC` は繰り上げるので、書き戻して同じ日付かで見分ける。
 *
 * @param text 日付の文字列。
 * @returns UTC のミリ秒。形が違うか、暦にない日付なら undefined。
 */
export function parseJstDay(text: string): number | undefined {
  const match = DATE.exec(text);
  if (match === null) return undefined;
  const utc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  return new Date(utc).toISOString().slice(0, 10) === text
    ? utc - JST_OFFSET_MS
    : undefined;
}

/**
 * JST の日付の始まりから、集計の期間を作る。終わりの日は、その日の終わりまでを含める。
 *
 * @param since 始まりの日の 0 時(`parseJstDay` の値)。省けば端を置かない。
 * @param until 終わりの日の 0 時(`parseJstDay` の値)。省けば端を置かない。
 * @returns 期間。終わりは、終わりの日の次の日の 0 時(含まない)。
 */
export function jstPeriod(
  since: number | undefined,
  until: number | undefined,
): MetricsPeriod {
  return {
    since: since === undefined ? null : new Date(since),
    until: until === undefined ? null : new Date(until + DAY_MS),
  };
}
