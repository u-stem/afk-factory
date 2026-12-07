// 基準の理由は docs/development/testing.md にある。

export const MINIMUM_PCT = 100;

const METRICS = ["statements", "branches", "functions", "lines"] as const;

type Metric = (typeof METRICS)[number];

type Count = { total: number; covered: number };

type Shortfall = { metric: Metric; pct: number };

// shadcn/ui の部品は生成されたもので、テストを書かない（CLAUDE.md）。
const GENERATED_DIR = "/src/client/components/ui/";

// テストファイルと、テストだけが使う補助(`*.test-support.ts`)。どちらも測らない。
const TEST_FILE = /\.test(?:-support)?\.[cm]?tsx?$/;
const SOURCE_FILE = /\.[cm]?tsx?$/;

/**
 * 計測用のコードを埋め込むファイルかを返す。
 *
 * @param path `bun test` が読み込んだファイルの絶対パス。
 * @param root リポジトリの絶対パス。
 */
export function shouldInstrument(path: string, root: string): boolean {
  return (
    path.startsWith(`${root}/src/`) &&
    SOURCE_FILE.test(path) &&
    !TEST_FILE.test(path) &&
    !path.startsWith(`${root}${GENERATED_DIR}`)
  );
}

/**
 * 下限に届かない指標を返す。
 *
 * @param summary 指標ごとの、対象の数と通った数。
 * @param minimum 下限の割合（%）。
 * @returns 下限に届かない指標と、その割合（小数第2位までで切り捨て）。
 *     対象が0件の指標は、下限に達したものとみなして含めない。
 */
export function findShortfalls(
  summary: Record<Metric, Count>,
  minimum: number,
): Shortfall[] {
  return METRICS.flatMap((metric) => {
    const { total, covered } = summary[metric];
    if (total === 0) return [];
    const pct = Math.floor((covered / total) * 10000) / 100;
    return pct < minimum ? [{ metric, pct }] : [];
  });
}
