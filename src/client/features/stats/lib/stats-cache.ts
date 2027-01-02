import type { StatsRange } from "@/client/features/stats/lib/stats-period";
import type { StatsScope } from "@/client/features/stats/lib/stats-scope";

/** 読んだ数字を、同じ問い合わせに使い回す時間。 */
export const STATS_CACHE_TTL_MS = 60_000;

/** 数字の問い合わせ。範囲と絞り込みである。 */
export type StatsQuery = StatsRange & StatsScope;

type Entry<T> = {
  readonly readAt: number;
  readonly value: T;
};

/**
 * 統計の数字を読む関数の、前に読めた答えの置き場を作る。
 *
 * 自動進行が入っている間は、アプリが5秒ごとにルーターを読み直す。そのたびに、全体と区切りごとの数字を、サーバーが計算し直す。
 * 数字は5秒では変わらないので、同じ範囲(始まり、終わり、区切りの単位)と同じ絞り込みの答えは、`ttlMs` が経つまで、要求を送らずに返す。
 * 答えは、問い合わせごとに覚える。デバイスが、見ている期間とは別に、初めの期間を先に読んでも、見ている期間の答えを忘れないようにするため。
 * 覚える数に、上限は置かない。条件をいくつ見比べても、使い回すためである。`ttlMs` を過ぎた答えは、次に読むときにまとめて消す。
 * 読めなかったときは、覚えない。
 *
 * @param options.ttlMs 答えを使い回す時間(ミリ秒)。
 * @param options.now 今の時刻(エポックからのミリ秒)。
 * @returns 問い合わせと読む関数を受け取り、答えを返す `load`。
 */
export function createStatsCache<T>(options: {
  ttlMs: number;
  now: () => number;
}): {
  load: (
    query: StatsQuery,
    read: (query: StatsQuery) => Promise<T>,
  ) => Promise<T>;
} {
  const kept = new Map<string, Entry<T>>();
  return {
    load: async (query, read) => {
      const { since, until, by, product, repository } = query;
      const key = JSON.stringify([
        since,
        until,
        by,
        product ?? null,
        repository ?? null,
      ]);
      const at = options.now();
      for (const [other, { readAt }] of kept) {
        if (at - readAt >= options.ttlMs) kept.delete(other);
      }
      const last = kept.get(key);
      if (last !== undefined) return last.value;
      const value = await read(query);
      kept.set(key, { readAt: at, value });
      return value;
    },
  };
}
