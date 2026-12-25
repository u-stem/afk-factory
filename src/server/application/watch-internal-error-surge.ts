import type { Clock } from "@/server/application/ports/clock";
import type { InternalErrorStore } from "@/server/application/ports/internal-error-store";
import type { InternalErrorSurgeStore } from "@/server/application/ports/internal-error-surge-store";
import {
  decideInternalErrorSurge,
  SURGE_LOOKBACK_MS,
} from "@/server/domain/internal-error-surge";

/**
 * 内部エラーの急増を見る、見張りの1回を作る。
 *
 * 急増したら記録し、収まったら終わりを書く。知らせるのは、続いている急増を読む側(`listAttention`)である。
 * 急増の状態は保存先に持つので、サーバーを起こし直しても、同じ急増として続く。
 *
 * @param deps 内部エラーの件数の保存先、急増の保存先、時刻の ports。
 * @returns 今の件数から、急増を始めるか終えるかを決めて、保存する関数。
 */
export function createWatchInternalErrorSurge(deps: {
  readonly errors: Pick<InternalErrorStore, "recordedSince" | "countByHour">;
  readonly surges: Pick<InternalErrorSurgeStore, "listSince" | "start" | "end">;
  readonly clock: Clock;
}): () => void {
  const { errors, surges, clock } = deps;
  return () => {
    const now = clock.now();
    const since = now.getTime() - SURGE_LOOKBACK_MS;
    const decision = decideInternalErrorSurge({
      now,
      hours: errors.countByHour(since),
      recordedSince: errors.recordedSince(),
      surges: surges.listSince(since),
    });
    if (decision.kind === "start") {
      surges.start({ startedAt: now, threshold: decision.threshold });
    } else if (decision.kind === "end") {
      surges.end(now);
    }
  };
}
