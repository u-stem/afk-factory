import type { PausedRun, Run } from "@/server/application/ports/run-repository";

/** テストが渡す一時停止の実行。再開した回数(`autoResumes`)を省いたものは、まだ再開していない(0回)とし、モデル(`lastRequestedModel`)を省いたものは、頼んでいない(null)とする。 */
export type PausedRunFixture = Run &
  Partial<Pick<PausedRun, "autoResumes" | "lastRequestedModel">>;

/**
 * テストの一時停止の実行を、`listPaused` が返す形にする。
 *
 * @param runs 実行。
 */
export function toPausedRuns(
  runs: readonly PausedRunFixture[],
): readonly PausedRun[] {
  return runs.map((run) => ({
    ...run,
    autoResumes: run.autoResumes ?? 0,
    lastRequestedModel: run.lastRequestedModel ?? null,
  }));
}
