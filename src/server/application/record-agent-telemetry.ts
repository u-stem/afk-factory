import type { AgentTelemetrySessions } from "@/server/application/agent-telemetry-sessions";
import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import type { Clock } from "@/server/application/ports/clock";
import {
  AGENT_TELEMETRY_EVENTS_PER_LAUNCH,
  AGENT_TELEMETRY_REQUESTS_PER_LAUNCH,
  type AgentApiCall,
  type AgentTelemetryEvent,
  normalizeAgentTelemetryEvent,
} from "@/server/domain/agent-telemetry";

/** `RecordAgentTelemetry.record` の答え。残した数は、`api_request` と `api_error` のうち、形が読めたものの数。 */
type AgentTelemetryAnswer =
  | { readonly ok: true; readonly kept: number }
  | { readonly ok: false; readonly reason: "unknown_session" };

/**
 * エージェントが送ったイベントを、起動の記録として残すユースケース。
 *
 * 残すのは、モデルの呼び出しの記録(`api_request` と `api_error`)だけである。
 * 残した記録は、読むための内訳である。費用と予算と起動を止める判断は、これで決めない。
 * 起動の進み方も、これで変えない。何も届かなくても、断っても、起動は同じに進む。
 */
export type RecordAgentTelemetry = {
  /**
   * トークンが、開いている起動のものかを、メモリだけで確かめる。
   *
   * 本文を読む前に、要求ごとに1回呼ぶ。知らない送り手の本文を、読まないため。
   * 要求を1回として数える(`AGENT_TELEMETRY_REQUESTS_PER_LAUNCH`)。超えた要求は断り、トークンを閉じる。
   *
   * @param token 要求の `Authorization` ヘッダーから取った値。
   */
  authorize(token: string): boolean;
  /**
   * 受けたイベントを、トークンが結ぶ起動に足す。
   *
   * 本文を読んだ後に、もう一度トークンを引く。読む間に、起動が終わっているかもしれないため。
   * 残す候補の数は、起動ごとに数える(`AGENT_TELEMETRY_EVENTS_PER_LAUNCH`)。超えたら、その分は残さず、トークンを閉じる。
   * 保存先の失敗は、そのまま投げる。
   *
   * @param input.token 要求の `Authorization` ヘッダーから取った値。
   * @param input.events 要求から読んだイベント。送り手が書いたままの値。
   * @returns 残した数。トークンが使えなければ `unknown_session`。
   */
  record(input: {
    readonly token: string;
    readonly events: readonly AgentTelemetryEvent[];
  }): AgentTelemetryAnswer;
};

/**
 * `RecordAgentTelemetry` を作る。
 *
 * @param deps.sessions 起動のトークンから、実行と起動の鍵を引く。
 * @param deps.calls 記録の保存先。
 * @param deps.clock 受けた時刻を決める。
 */
export function createRecordAgentTelemetry(deps: {
  readonly sessions: Pick<AgentTelemetrySessions, "use" | "receive" | "admit">;
  readonly calls: Pick<AgentApiCallRepository, "addAll">;
  readonly clock: Clock;
}): RecordAgentTelemetry {
  return {
    authorize: (token) =>
      deps.sessions.admit(token, AGENT_TELEMETRY_REQUESTS_PER_LAUNCH),
    record({ token, events }) {
      const launch = deps.sessions.use(token);
      if (launch === null) return { ok: false, reason: "unknown_session" };
      const receivedAt = deps.clock.now().getTime();
      const records: AgentApiCall[] = [];
      for (const event of events) {
        const record = normalizeAgentTelemetryEvent(event, receivedAt);
        if (record !== null) records.push(record);
      }
      if (
        !deps.sessions.receive(
          token,
          records.length,
          AGENT_TELEMETRY_EVENTS_PER_LAUNCH,
        )
      ) {
        return { ok: false, reason: "unknown_session" };
      }
      if (records.length > 0) {
        deps.calls.addAll(launch.runId, launch.launchKey, records);
      }
      return { ok: true, kept: records.length };
    },
  };
}
