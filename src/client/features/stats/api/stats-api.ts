import {
  createStatsCache,
  STATS_CACHE_TTL_MS,
  type StatsQuery,
} from "@/client/features/stats/lib/stats-cache";
import type { StatsRange } from "@/client/features/stats/lib/stats-period";
import type { StatsScope } from "@/client/features/stats/lib/stats-scope";
import { createApiClient } from "@/client/lib/api-client";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { Metrics, MetricsSeries } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/metrics` のような、オリジンからのパスになる。
const metrics = createApiClient<AppType>().api.metrics;

/** 統計の画面が読む数字。 */
export type Stats = {
  /** 数えた範囲。 */
  readonly range: StatsRange;
  /** 数えた絞り込み。全体の数字であることを示すかは、選択欄ではなく、数字と組のこの値で決める。 */
  readonly scope: StatsScope;
  /** 範囲全体の数字。 */
  readonly metrics: Metrics;
  /** 範囲を区切りに分けた数字。古い順。 */
  readonly series: MetricsSeries;
};

/**
 * 範囲全体の数字と、区切りごとの数字を、並べて読む。
 *
 * どちらも同じ両端の日付と絞り込みで問い合わせる。日付をまたぐ瞬間に、片方だけが翌日になって、2つの数字が食い違わないようにするため。
 *
 * @param query 数える範囲と絞り込み。両端の日付は JST で、含む。
 * @returns 範囲、絞り込み、全体の数字、区切りごとの数字。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。読めなかったときの扱いは、ルートの loader が決める。
 */
async function fetchStats(query: StatsQuery): Promise<Stats> {
  const { since, until, by, product, repository } = query;
  const scope = { product, repository };
  const [total, series] = await Promise.all([
    sendRequest(() => metrics.$get({ query: { since, until, ...scope } })),
    sendRequest(() =>
      metrics.series.$get({ query: { since, until, by, ...scope } }),
    ),
  ]);
  // RPC の型には 200 しかないが、400 や 500 も届きうる。
  if (total.status !== 200 || series.status !== 200) {
    throw new RequestFailure(
      `Failed to load the metrics: ${total.status} ${series.status}`,
    );
  }
  return {
    range: { since, until, by },
    scope,
    metrics: await total.json(),
    series: await series.json(),
  };
}

// 同じ範囲と絞り込みの答えを、`STATS_CACHE_TTL_MS` の間、使い回す。理由は `createStatsCache` にある。
const cache = createStatsCache<Stats>({
  ttlMs: STATS_CACHE_TTL_MS,
  now: Date.now,
});

/**
 * 範囲と絞り込みの数字を読む。同じものを、1分以内に読み直したときは、要求を送らずに、前の答えを返す。
 *
 * 自動進行が入っている間の、5秒ごとの読み直しで、サーバーが同じ数字を計算し直さないようにするため。
 *
 * @param query 数える範囲と絞り込み。両端の日付は JST で、含む。
 * @returns 範囲、絞り込み、全体の数字、区切りごとの数字。
 * @throws 読めなかったとき(`fetchStats` と同じ)。読めなかった答えは、使い回さない。
 */
export function fetchStatsCached(query: StatsQuery): Promise<Stats> {
  return cache.load(query, fetchStats);
}
