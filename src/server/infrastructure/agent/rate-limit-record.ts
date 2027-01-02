import type { Clock } from "@/server/application/ports/clock";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import { mergeUsageWindows } from "@/server/domain/usage-window";

/** 最後に知らされた、利用の状態と枠の記録。 */
export type RateLimitRecord = Pick<
  FactoryStatus,
  "lastRateLimit" | "recordRateLimit"
>;

/**
 * 利用の状態と枠を、メモリに覚えるものを作る。サーバーを起動し直すと消える。
 *
 * 記録するたびに、状態と解除の時刻は新しいものに替え、枠は名前ごとに重ねる(`mergeUsageWindows`)。
 * 受け取った時刻が古い知らせは、状態と解除の時刻を替えず、枠だけを重ねる。
 * claude と codex は、別々の記録を持つ。
 *
 * @param clock 記録した時刻と、枠を重ねるときの今の時刻を決める。
 * @returns 記録。
 */
export function createRateLimitRecord(clock: Clock): RateLimitRecord {
  let last: ReturnType<FactoryStatus["lastRateLimit"]> = null;
  return {
    lastRateLimit: () => last,
    recordRateLimit(info) {
      const now = clock.now();
      const recorded = last;
      // 受け取った時刻が、記録より古い知らせは、状態と解除の時刻を替えない。
      // その知らせだけが載せた枠は、記録の枠に重ねる。同じ名前の枠は、記録のものを残す。
      // 時計が、記録した時刻より前に戻っていれば、受け取った時刻を比べられないので、比べずに新しい知らせとして記録する。
      if (
        recorded !== null &&
        now.getTime() >= recorded.recordedAt.getTime() &&
        info.observedAt.getTime() < recorded.info.observedAt.getTime()
      ) {
        last = {
          ...recorded,
          info: {
            ...recorded.info,
            windows: mergeUsageWindows(
              info.windows,
              recorded.info.windows,
              now,
            ),
          },
        };
        return;
      }
      last = {
        info: {
          ...info,
          windows: mergeUsageWindows(
            recorded?.info.windows ?? [],
            info.windows,
            now,
          ),
        },
        recordedAt: now,
      };
    },
  };
}
