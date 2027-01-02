import {
  livePausedRuns,
  usageLimitEndsMs,
} from "@/server/application/paused-runs";
import type { Clock } from "@/server/application/ports/clock";
import type { CodexLogin } from "@/server/application/ports/codex-login";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { activeUsageLimitEndMs } from "@/server/domain/usage-limit";
import { usedUpCodexEndsMs } from "@/server/domain/usage-window";

/** 人が頼んだエージェントを、起こせない理由。`untilMs` は、利用の上限が解ける時刻(UTC のミリ秒)。 */
type AgentUnavailable =
  | { readonly reason: "not_logged_in" | "codex_not_logged_in" }
  | { readonly reason: "usage_limited"; readonly untilMs: number };

/**
 * 実行の外で、人が頼んだエージェントを起こしてよいかを、着手と同じ読み出しで見る。
 *
 * 人が頼んだ作業なので、自動進行の入切と、使用率の上限と、PR の確認待ちの上限は見ない。
 *
 * @param deps ログインと利用の上限の知らせ、一時停止の実行、時刻。
 * @param usesCodex codex で起こすか。codex のログインは、codex で起こすときだけ見る。利用の上限は、起こす CLI のものだけを見る。
 * @returns 起こせない理由。起こしてよければ undefined。
 */
export async function agentUnavailable(
  deps: {
    readonly status: Pick<FactoryStatus, "login" | "lastRateLimit">;
    readonly runs: Pick<RunRepository, "listPaused">;
    readonly workItems: Pick<WorkItemRepository, "findById">;
    readonly clock: Clock;
    readonly codexLogin: Pick<CodexLogin, "check">;
  },
  usesCodex: boolean,
): Promise<AgentUnavailable | undefined> {
  const now = deps.clock.now();
  const login = await deps.status.login();
  // 読めないログインは、ログインしていないときと同じに扱う。着手と同じである。
  if (
    login === undefined ||
    !login.loggedIn ||
    (login.expiresAt !== null && login.expiresAt.getTime() <= now.getTime())
  ) {
    return { reason: "not_logged_in" };
  }
  if (usesCodex && (await deps.codexLogin.check()) !== "logged_in") {
    return { reason: "codex_not_logged_in" };
  }
  // 利用の上限は、最後の知らせと、利用の上限で一時停止した実行の両方から見る。起こし直してメモリの知らせが消えても、解除まで控えるため。
  const paused = livePausedRuns(deps);
  const rateLimit = deps.status.lastRateLimit();
  const ends = [
    ...usageLimitEndsMs(rateLimit, paused, {
      claude: !usesCodex,
      codex: usesCodex,
    }),
    ...(usesCodex ? usedUpCodexEndsMs(rateLimit?.info.windows ?? []) : []),
  ];
  const untilMs = activeUsageLimitEndMs(ends, now.getTime());
  return untilMs === null ? undefined : { reason: "usage_limited", untilMs };
}
