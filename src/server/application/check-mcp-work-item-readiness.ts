import type {
  CheckWorkItemReadiness,
  CheckWorkItemReadinessInput,
} from "@/server/application/check-work-item-readiness";
import type { Clock } from "@/server/application/ports/clock";
import { READINESS_MCP_LIMIT } from "@/server/domain/work-item-readiness";

/** MCP の入口から頼んだ確かめが、窓の中の上限に達していて、始めなかったこと。 */
type CheckLimitReached = {
  readonly ok: false;
  readonly reason: "too_many_checks";
  /** 窓の中で頼める数。 */
  readonly limit: number;
  /** 次に頼めるまでの秒数。窓の中でいちばん古い確かめが、窓の外に出るまで。 */
  readonly retryAfterSeconds: number;
};

export type CheckMcpWorkItemReadiness = (
  input: CheckWorkItemReadinessInput,
  signal: AbortSignal,
) => Promise<Awaited<ReturnType<CheckWorkItemReadiness>> | CheckLimitReached>;

/**
 * MCP の入口から登録の前の確かめを頼むユースケースを作る。
 *
 * 直近 `READINESS_MCP_LIMIT.windowMs` の間に、`READINESS_MCP_LIMIT.calls` 回に達していたら、確かめを始めない。
 * 数えるのは、入力が決まりに合い、ほかの確かめに断られなかった確かめである。入力が決まりに合わないときと、ほかの確かめが動いていたときは、
 * 何も使っていないので数えない。新しい作業の開始を止めていて、エージェントを起こさなかった答え(`held`)も、数えない。確かめが例外で終わったときは、エージェントを起こした後の失敗でありうるので数える。
 * 数は、メモリにだけ持つ。サーバーを起こし直すと消える。画面と CLI の入口は、この上限を受けない。
 * エージェントが使える時間も、この入口だけ短くする(`READINESS_MCP_LIMIT.timeoutMs`)。
 *
 * @param deps 確かめのユースケースと、時計。
 * @returns 入力と止める合図を受けて、答えか、断る理由を返す関数。
 */
export function createCheckMcpWorkItemReadiness(deps: {
  readonly check: CheckWorkItemReadiness;
  readonly clock: Clock;
}): CheckMcpWorkItemReadiness {
  // 数えた確かめを始めた時刻(ミリ秒)。古いものから並ぶ。
  const started: number[] = [];
  return async (input, signal) => {
    const now = deps.clock.now().getTime();
    const windowStart = now - READINESS_MCP_LIMIT.windowMs;
    let oldest = started[0];
    while (oldest !== undefined && oldest <= windowStart) {
      started.shift();
      oldest = started[0];
    }
    if (oldest !== undefined && started.length >= READINESS_MCP_LIMIT.calls) {
      return {
        ok: false,
        reason: "too_many_checks",
        limit: READINESS_MCP_LIMIT.calls,
        retryAfterSeconds: Math.ceil(
          (oldest + READINESS_MCP_LIMIT.windowMs - now) / 1000,
        ),
      };
    }
    let result: Awaited<ReturnType<CheckWorkItemReadiness>>;
    try {
      result = await deps.check(input, signal, READINESS_MCP_LIMIT.timeoutMs);
    } catch (error) {
      started.push(now);
      throw error;
    }
    // 止めている間の答え(`held`)は、エージェントを起こしていないので、数えない。
    if (result.ok && result.value.agent !== "held") started.push(now);
    return result;
  };
}
