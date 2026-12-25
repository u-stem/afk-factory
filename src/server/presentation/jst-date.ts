import type { MetricsPeriod } from "@/server/domain/metrics";
import { JST_OFFSET_MS } from "@/server/domain/metrics-series";

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` の形。暦にある日付かは、`parseJstDay` が見る。MCP の入口は、ツールの入力の `pattern` に使う。 */
export const JST_DAY_PATTERN = DATE;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `YYYY-MM-DD` の日付を、JST のその日の0時の時刻にする。
 *
 * 暦にない日付(2月30日など)は断る。`Date.UTC` は繰り上げるので、書き戻して同じ日付かで見分ける。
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

// 日付の文字列を、その日の0時にする。読めない日付は、端を置かないものとして黙って通さず、投げる。
function dayStart(text: string): number {
  const start = parseJstDay(text);
  if (start === undefined)
    throw new Error(`"${text}" is not a date in YYYY-MM-DD`);
  return start;
}

/**
 * JST の日付から、集計の期間を作る。終わりの日は、その日の終わりまでを含める。
 *
 * @param since 始まりの日(`YYYY-MM-DD`)。省けば端を置かない。
 * @param until 終わりの日(`YYYY-MM-DD`)。省けば端を置かない。
 * @returns 期間。終わりは、終わりの日の次の日の0時(含まない)。
 * @throws 暦にある日付でないとき。呼ぶ側が、先に形を確かめる(`jstDay`)。
 */
export function jstPeriod(
  since: string | undefined,
  until: string | undefined,
): MetricsPeriod {
  return {
    since: since === undefined ? null : new Date(dayStart(since)),
    until: until === undefined ? null : new Date(dayStart(until) + DAY_MS),
  };
}
