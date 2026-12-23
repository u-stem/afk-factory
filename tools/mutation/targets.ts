// 変異をかける行と、流すテストを選ぶ。入出力を持たない。

import type { ChangedLines } from "@/server/domain/changed-lines";

const SOURCE_ROOT = "src/server/";

// 配線だけのファイル、型だけの ports、生成されたマイグレーションは、テストで守る判断を持たない。
const EXCLUDED_PREFIXES = [
  "src/server/main.ts",
  "src/server/application/ports/",
  "src/server/infrastructure/db/migrations/",
];

const EXCLUDED_SUFFIXES = [".test.ts", ".test-support.ts"];

// 隣のテストの名前の終わり。対象の `.ts` を、これに置き換える。
const NEIGHBOR_SUFFIXES = [".small.test.ts", ".medium.test.ts"];

// 差分で変えても流さないテスト。リポジトリの git を読むので、`.git` のない Stryker の写しの中では、書き換える前から落ちる。
// どれも、変異をかける `src/server/` の振る舞いを確かめるテストではないので、除いても、見つかる変異は減らない。
// 対象の隣のテストには効かない。`src/server/` のテストは、ここに足さず、写しの中でも落ちない形に直す。
// 洗い出し方は docs/development/testing.md の「ミューテーションテスト」にある。
const EXCLUDED_TESTS = [
  "src/architecture.medium.test.ts",
  "src/cli/version.medium.test.ts",
  "tools/review-bench/problems.medium.test.ts",
];

const TEST_FILE = /\.(?:small|medium)\.test\.tsx?$/;

/** 変異をかける行と、流すテスト。 */
export type Targets = {
  /** 対象のファイルごとの、変えた行。 */
  readonly lines: ChangedLines;
  /** 流すテスト。リポジトリの直下からのパスで、重なりがなく、パスの順に並ぶ。 */
  readonly testFiles: readonly string[];
};

function isTarget(path: string): boolean {
  return (
    path.startsWith(SOURCE_ROOT) &&
    path.endsWith(".ts") &&
    !EXCLUDED_PREFIXES.some((prefix) => path.startsWith(prefix)) &&
    !EXCLUDED_SUFFIXES.some((suffix) => path.endsWith(suffix))
  );
}

/**
 * 差分から、変異をかける行と、流すテストを選ぶ。
 *
 * テストは、対象と同じフォルダで同じ名前のものと、差分で変えたものである。差分で変えたもののうち、`EXCLUDED_TESTS` は除く。
 *
 * @param changed 差分が足した行(`changedLinesOf`)。
 * @param changedFiles 差分で足したか変えたファイル。行を消しただけのファイルも含む。`changed` は、それを持たないため。
 * @param files リポジトリにあるすべてのファイル。隣のテストがあるかを、これで決める。
 * @returns 選んだ行とテスト。
 */
export function selectTargets(
  changed: ChangedLines,
  changedFiles: readonly string[],
  files: ReadonlySet<string>,
): Targets {
  const lines = new Map([...changed].filter(([path]) => isTarget(path)));
  const neighbors = [...lines.keys()].flatMap((path) =>
    NEIGHBOR_SUFFIXES.map((suffix) => path.replace(/\.ts$/, suffix)).filter(
      (test) => files.has(test),
    ),
  );
  const changedTests = changedFiles.filter(
    (path) => TEST_FILE.test(path) && !EXCLUDED_TESTS.includes(path),
  );
  return {
    lines,
    testFiles: [...new Set([...neighbors, ...changedTests])].toSorted(),
  };
}

/**
 * 変えた行を、Stryker の `mutate` に渡す `パス:始め-終わり` の並びにまとめる。続いた行は、1つの範囲にする。
 *
 * @param lines ファイルごとの、変えた行。
 * @returns 範囲の並び。
 */
export function mutateRanges(lines: ChangedLines): readonly string[] {
  return [...lines].flatMap(([path, numbers]) => {
    const ranges: { start: number; end: number }[] = [];
    for (const line of [...numbers].toSorted((a, b) => a - b)) {
      const last = ranges.at(-1);
      if (last !== undefined && last.end + 1 === line) last.end = line;
      else ranges.push({ start: line, end: line });
    }
    return ranges.map(({ start, end }) => `${path}:${start}-${end}`);
  });
}
