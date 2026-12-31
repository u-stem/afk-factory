import type { RunScreenshots } from "@/server/domain/screenshots";

/** 画面の撮影の記録の保存先。 */
export interface RunScreenshotsRepository {
  /**
   * 記録を書く。同じ実行の行があれば、置き換える。
   *
   * @param screenshots 書く記録。
   */
  save(screenshots: RunScreenshots): void;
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
  findByRun(runId: string): RunScreenshots | undefined;
}
