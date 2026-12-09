// 計測データから、下限の判定とレポートの出力を行う。
// 1つのプロセスで流す `bun test`（preload.ts）と、`--parallel` で流す run.ts が共有する。

import {
  type CoverageMap,
  type CoverageMapData,
  createCoverageMap,
} from "istanbul-lib-coverage";

import { findShortfalls, MINIMUM_PCT } from "./policy";

type Evaluation = {
  /** レポートに出す計測データ。計測用のコードが1度も動かなかったときは undefined。 */
  coverageMap: CoverageMap | undefined;
  /** 失敗の理由。下限に届いているときは undefined。 */
  error: string | undefined;
};

/**
 * 計測データが、下限に届いているかを判定する。
 *
 * @param data istanbul の計測データ。計測用のコードが1度も動かなければ null。
 * @param instrumentedFiles 計測用のコードを埋め込んだファイルの数。
 * @returns レポートに出す計測データと、失敗の理由。
 *     `src/` を1つも読まなかったとき（埋め込んだ数が0でデータが無い）は、どちらも undefined で、失敗にしない。
 */
export function evaluateCoverage(
  data: CoverageMapData | null,
  instrumentedFiles: number,
): Evaluation {
  if (data === null) {
    // 埋め込んだのにデータが無いなら、埋め込んだコードが記録していない。
    // 黙って通すと 100% の検査が無効になるので、失敗させる。
    return {
      coverageMap: undefined,
      error:
        instrumentedFiles > 0
          ? "Coverage data is missing: instrumentation did not run"
          : undefined,
    };
  }

  const coverageMap = createCoverageMap(data);
  const { statements, branches, functions, lines } =
    coverageMap.getCoverageSummary();
  const shortfalls = findShortfalls(
    { statements, branches, functions, lines },
    MINIMUM_PCT,
  );
  if (shortfalls.length === 0) return { coverageMap, error: undefined };
  const list = shortfalls.map((s) => `${s.metric} ${s.pct}%`).join(", ");
  return { coverageMap, error: `Coverage is below ${MINIMUM_PCT}%: ${list}` };
}

/**
 * コンソールに、合計と、100% に届かないファイルだけを出す。
 * `coverage/` には HTML と lcov を出す。
 *
 * @param coverageMap 出す計測データ。
 * @param reportDir HTML と lcov の出力先。
 */
export async function writeReports(
  coverageMap: CoverageMap,
  reportDir: string,
) {
  const [{ createContext }, reports] = await Promise.all([
    import("istanbul-lib-report"),
    import("istanbul-reports"),
  ]);
  const context = createContext({ dir: reportDir, coverageMap });
  reports.create("text", { skipFull: true }).execute(context);
  reports.create("text-summary").execute(context);
  // 書き出しは数ミリ秒で済むので、毎回出す。
  reports.create("html").execute(context);
  reports.create("lcovonly").execute(context);
}
