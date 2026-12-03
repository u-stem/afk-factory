import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { FactorySettings } from "@/server/domain/factory-settings";

/** ファクトリー全体の今の状態。 */
type Factory = {
  readonly settings: FactorySettings;
  readonly login: Awaited<ReturnType<FactoryStatus["login"]>>;
  /** 最後に知らされた利用の上限の状態。起動してからまだなければ null。 */
  readonly usage: RateLimitInfo | null;
  /** 進行中の実行の作業項目。なければ null。 */
  readonly runningWorkItemId: string | null;
  /** 着手できない印のある作業項目。 */
  readonly blocked: ReturnType<StartBlocks["list"]>;
};

export type GetFactory = () => Promise<Factory>;

/**
 * ファクトリー全体の今の状態を返すユースケースを作る。
 *
 * @param deps 設定と実行の保存先、ファクトリーの外の状態、着手と同じ印の置き場、ログインを読む時間の上限。
 * @returns 設定、ログイン、利用の上限、進行中の作業項目、着手できない印を返す関数。
 */
export function createGetFactory(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly status: Pick<FactoryStatus, "login" | "lastRateLimit">;
  readonly runs: Pick<RunRepository, "findRunning">;
  readonly blocks: StartBlocks;
  /** ログインを読むのを諦めるミリ秒。画面の応答が間に合う長さにする。 */
  readonly loginTimeoutMs: number;
}): GetFactory {
  return async () => ({
    settings: deps.settings.get(),
    login: await deps.status.login(deps.loginTimeoutMs),
    usage: deps.status.lastRateLimit()?.info ?? null,
    runningWorkItemId: deps.runs.findRunning()?.workItemId ?? null,
    blocked: deps.blocks.list(),
  });
}
