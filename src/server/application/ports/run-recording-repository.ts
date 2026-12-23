import type { RunRecording } from "@/server/domain/recording";

/** 録画の記録の保存先。 */
export interface RunRecordingRepository {
  /**
   * 記録を書く。同じ実行の行があれば、置き換える。
   *
   * @param recording 書く記録。
   */
  save(recording: RunRecording): void;
  /**
   * 実行の記録を消す。なければ、何もしない。
   *
   * @param runId 実行の ID。
   */
  remove(runId: string): void;
  /**
   * 実行の記録を返す。
   *
   * @param runId 実行の ID。
   * @returns 記録。なければ undefined。
   */
  findByRun(runId: string): RunRecording | undefined;
  /**
   * 作業項目の実行の記録を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID ごとの記録。記録のない実行は持たない。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, RunRecording>;
}
