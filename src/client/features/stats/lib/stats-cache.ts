import type { StatsRange } from "@/client/features/stats/lib/stats-period";

/** 読んだ数字を、同じ範囲に使い回す時間。 */
export const STATS_CACHE_TTL_MS = 60_000;

type Entry<T> = {
  readonly key: string;
  readonly readAt: number;
  readonly value: T;
};

/**
 * 統計の数字を読む関数の、前に読めた答えの置き場を作る。
 *
 * 自動進行が入っている間は、アプリが5秒ごとにルーターを読み直す。そのたびに、全体と区切りごとの数字を、サーバーが計算し直す(4週なら29回)。
 * 数字は5秒では変わらないので、同じ範囲(始まり、終わり、区切りの単位)の答えは、`ttlMs` が経つまで、要求を送らずに返す。
 * 範囲が違えば、いつも読む。読めなかったときは、覚えない。置き場は1つの答えだけを持つ。
 *
 * @param options.ttlMs 答えを使い回す時間(ミリ秒)。
 * @param options.now 今の時刻(エポックからのミリ秒)。
 * @returns 範囲と読む関数を受け取り、答えを返す `load`。
 */
export function createStatsCache<T>(options: {
  ttlMs: number;
  now: () => number;
}): {
  load: (
    range: StatsRange,
    read: (range: StatsRange) => Promise<T>,
  ) => Promise<T>;
} {
  let last: Entry<T> | undefined;
  return {
    load: async (range, read) => {
      const key = `${range.since} ${range.until} ${range.by}`;
      const at = options.now();
      if (
        last !== undefined &&
        last.key === key &&
        at - last.readAt < options.ttlMs
      ) {
        return last.value;
      }
      const value = await read(range);
      last = { key, readAt: at, value };
      return value;
    },
  };
}
