import type { PausedRun, Run } from "@/server/application/ports/run-repository";

/** テストが渡す一時停止の実行。再開した回数(`autoResumes`)を省いたものは、まだ再開していない(0回)とする。 */
export type PausedRunFixture = Run & { readonly autoResumes?: number };

/**
 * テストの一時停止の実行を、`listPaused` が返す形にする。
 *
 * @param runs 実行。再開した回数を持たないものは、0回にする。
 */
export function toPausedRuns(
  runs: readonly PausedRunFixture[],
): readonly PausedRun[] {
  return runs.map((run) => ({ ...run, autoResumes: run.autoResumes ?? 0 }));
}
