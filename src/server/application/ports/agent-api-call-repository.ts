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
}
