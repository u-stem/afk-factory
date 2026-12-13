import { hc } from "hono/client";

import type { StatsRange } from "@/client/features/stats/lib/stats-period";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { Metrics, MetricsSeries } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/metrics` のような、オリジンからのパスになる。
const metrics = hc<AppType>("/").api.metrics;

/** 統計の画面が読む数字。 */
export type Stats = {
  /** 数えた範囲。 */
  readonly range: StatsRange;
  /** 範囲全体の数字。 */
  readonly metrics: Metrics;
  /** 範囲を区切りに分けた数字。古い順。 */
  readonly series: MetricsSeries;
};

/**
 * 範囲全体の数字と、区切りごとの数字を、並べて読む。
 *
 * どちらも同じ両端の日付で問い合わせる。日付をまたぐ瞬間に、片方だけが翌日になって、2つの数字が食い違わないようにするため。
 *
 * @param range 数える範囲。両端の日付は JST で、含む。
 * @returns 範囲、全体の数字、区切りごとの数字。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchStats(range: StatsRange): Promise<Stats> {
  const { since, until, by } = range;
  const [total, series] = await Promise.all([
    sendRequest(() => metrics.$get({ query: { since, until } })),
    sendRequest(() => metrics.series.$get({ query: { since, until, by } })),
  ]);
  // RPC の型には 200 しかないが、400 や 500 も届きうる。
  if (total.status !== 200 || series.status !== 200) {
    throw new RequestFailure(
      `Failed to load the metrics: ${total.status} ${series.status}`,
    );
  }
  return {
    range,
    metrics: await total.json(),
    series: await series.json(),
  };
}
