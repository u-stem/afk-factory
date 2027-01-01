import {
  STATS_PERIODS,
  type StatsRange,
} from "@/client/features/stats/lib/stats-period";

/** 読んだ数字を、同じ範囲に使い回す時間。 */
export const STATS_CACHE_TTL_MS = 60_000;

// 覚えておく範囲の数。選べる期間の数と同じで、どの期間を行き来しても、覚えた答えを使える。
const KEPT_RANGES = STATS_PERIODS.length;

type Entry<T> = {
  readonly readAt: number;
  readonly value: T;
};

/**
 * 統計の数字を読む関数の、前に読めた答えの置き場を作る。
 *
 * 自動進行が入っている間は、アプリが5秒ごとにルーターを読み直す。そのたびに、全体と区切りごとの数字を、サーバーが計算し直す。
 * 数字は5秒では変わらないので、同じ範囲(始まり、終わり、区切りの単位)の答えは、`ttlMs` が経つまで、要求を送らずに返す。
 * 答えは、範囲ごとに覚える。デバイスが、見ている期間とは別に、初めの期間を先に読んでも、見ている期間の答えを忘れないようにするため。
 * 読めなかったときは、覚えない。`KEPT_RANGES` を超えたら、先に読んだものから忘れる。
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
  const kept = new Map<string, Entry<T>>();
  return {
    load: async (range, read) => {
      const key = `${range.since} ${range.until} ${range.by}`;
      const at = options.now();
      const last = kept.get(key);
      if (last !== undefined && at - last.readAt < options.ttlMs) {
        return last.value;
      }
      const value = await read(range);
      // 入れ直して、並びの末尾(いちばん新しい所)へ移す。
      kept.delete(key);
      kept.set(key, { readAt: at, value });
      for (const oldest of kept.keys()) {
        if (kept.size <= KEPT_RANGES) break;
        kept.delete(oldest);
      }
      return value;
    },
  };
}
