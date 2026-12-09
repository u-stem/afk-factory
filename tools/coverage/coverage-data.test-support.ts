import type { FileCoverageData } from "istanbul-lib-coverage";

/**
 * 文だけを持つ、1ファイルぶんの計測データを作る。
 *
 * @param path ファイルのパス。
 * @param hits 文ごとの実行回数。文は1行に1つ置く。
 * @returns istanbul の1ファイルぶんの計測データ。
 */
export function fileCoverage(path: string, hits: number[]): FileCoverageData {
  const range = (line: number) => ({
    start: { line, column: 0 },
    end: { line, column: 1 },
  });
  return {
    path,
    statementMap: Object.fromEntries(hits.map((_, i) => [i, range(i + 1)])),
    fnMap: {},
    branchMap: {},
    s: Object.fromEntries(hits.map((count, i) => [i, count])),
    f: {},
    b: {},
  };
}
