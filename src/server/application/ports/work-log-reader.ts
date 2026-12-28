import type { WorkLogLine } from "@/server/domain/work-log";

/** 実行のエージェントの出力から読んだ、作業ログの素材。`headCut` は、大きいので先頭を読まなかったか。 */
export type WorkLogSource = {
  readonly lines: readonly WorkLogLine[];
  readonly headCut: boolean;
};

/** 実行のエージェントの出力(`agent.jsonl`)を読む。 */
export interface WorkLogReader {
  /**
   * 実行の出力を、末尾から決まった大きさまで読む。
   *
   * ファイルがなければ、空の素材を返す。壊れた行は、読み飛ばす。
   *
   * @param runId 出力を読む実行の ID。
   * @returns ファイルの順に並べた素材。
   */
  read(runId: string): Promise<WorkLogSource>;
  /**
   * セッションの会話が、自動で要約に置き換えられた回数を数える。
   *
   * 要約は、出力のどこにもありうるので、`read` と違い、大きいファイルも先頭から読む。
   * ファイルがなければ 0 を返す。壊れた行は、読み飛ばす。
   *
   * @param runId 出力を読む実行の ID。
   * @param sessionId 数えるセッションの ID。同じ実行の、ほかのセッションの要約は数えない。
   */
  countSummaries(runId: string, sessionId: string): Promise<number>;
}
