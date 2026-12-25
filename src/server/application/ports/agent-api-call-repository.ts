import type { AgentApiCall } from "@/server/domain/agent-telemetry";

/** エージェントがモデルを呼んだ記録(`AgentApiCall`)の保存先。 */
export interface AgentApiCallRepository {
  /**
   * 1回の起動の記録を足す。
   *
   * 同じ起動の、同じ通し番号の記録は、重ねずに、先に足した方を残す。
   * 1回の起動で持つ行は、`AGENT_TELEMETRY_ROWS_PER_LAUNCH` までである。超える分は、捨てる。
   * 足した行は書き換えない。
   *
   * @param runId 起動した実行の ID。
   * @param launchKey 起動の鍵。`run_launches.telemetry_key` と同じ値。
   * @param records 足す記録。
   */
  addAll(
    runId: string,
    launchKey: string,
    records: readonly AgentApiCall[],
  ): void;

  /**
   * 1つの実行が持つ記録を、起動の鍵ごとに読む。
   *
   * ほかの実行の記録は、返さない。起動の鍵は、実行の出力(`agent.jsonl`)の印に書かれた値で、エージェントが書き換えられるため。
   * 種類か失敗の種類が、決めたものでない行は、読み飛ばす。
   * 記録は、起動ごとに通し番号の順に並ぶ。
   *
   * @param runId 読む実行の ID。
   * @returns 起動の鍵から、その起動の記録への表。記録のない実行は空。
   */
  listByRun(runId: string): ReadonlyMap<string, readonly AgentApiCall[]>;

  /**
   * 1回の起動の記録を読む。
   *
   * 実行の ID と起動の鍵の両方が合う記録だけを返す。鍵が同じでも、ほかの実行の記録は返さない。
   * 読み飛ばす行と、並びは、`listByRun` と同じである。
   *
   * @param runId 起動した実行の ID。
   * @param launchKey 起動の鍵。
   * @returns 起動の記録。なければ空。
   */
  listByLaunch(runId: string, launchKey: string): readonly AgentApiCall[];
}
