type Input = {
  /** `bun test` の終了コード。シグナルで死んだときは null。 */
  testExitCode: number | null;
  /** `COVERAGE=off` で、計測を外しているか。 */
  coverageOff: boolean;
  /** 計測データの失敗の理由。1つも無ければ空。 */
  coverageErrors: string[];
};

type Outcome = {
  exitCode: number;
  /** stderr に出す、失敗の理由。 */
  messages: string[];
};

/**
 * `bun run test:parallel` の終了コードと、出す理由を決める。
 *
 * @param input テストの結果と、計測データの検査の結果。
 * @returns テストが失敗したときは、その終了コードを保つ。
 *     テストが通っても計測データが失敗なら 1 にする。
 *     `COVERAGE=off` のときは、計測データを見ない。
 */
export function decideExitCode(input: Input): Outcome {
  const messages: string[] = [];
  if (input.testExitCode === null) {
    messages.push("The test run was stopped by a signal");
  }
  const testExitCode = input.testExitCode ?? 1;
  if (input.coverageOff) return { exitCode: testExitCode, messages };

  messages.push(...input.coverageErrors);
  const exitCode =
    testExitCode !== 0 ? testExitCode : input.coverageErrors.length > 0 ? 1 : 0;
  return { exitCode, messages };
}
