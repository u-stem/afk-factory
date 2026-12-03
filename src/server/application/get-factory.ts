import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { StartIdleReason } from "@/server/application/start-next-work-item";
import type { StartState } from "@/server/application/start-state";
import type { FactorySettings } from "@/server/domain/factory-settings";

type LoginStatus = Awaited<ReturnType<FactoryStatus["login"]>>;

/** ファクトリー全体の今の状態。 */
type Factory = {
  readonly settings: FactorySettings;
  readonly login: LoginStatus & {
    /** ログインするために、端末で流すコマンド。 */
    readonly command: string;
  };
  /** 最後に知らされた利用の上限の状態。起動してからまだなければ null。 */
  readonly usage: RateLimitInfo | null;
  /** 進行中の実行の作業項目。実行がないか、項目が消えていれば null。 */
  readonly running: {
    readonly id: string;
    readonly number: number;
    readonly title: string;
  } | null;
  /** 最後の着手の確かめが着手しなかった理由。まだ確かめていないか、最後に着手したなら null。 */
  readonly idleReason: StartIdleReason | null;
  /** 確認待ちの作業項目の数。 */
  readonly inReviewCount: number;
  /** エージェントに検証の失敗を直させる回数の上限。 */
  readonly fixLimit: number;
  /** 着手できない印のある作業項目。 */
  readonly blocked: ReturnType<StartBlocks["list"]>;
};

export type GetFactory = () => Promise<Factory>;

// ログインの答えを使い回す長さ。画面を開くたびに、claude を動かさないため。
const LOGIN_CACHE_MS = 30 * 1000;

/**
 * ファクトリー全体の今の状態を返すユースケースを作る。
 *
 * ログインの答えは、最後に読んでから30秒の間は読み直さずに使い回す。
 * 着手の確かめのログインの読み方は、これとは別で、毎回読む。
 *
 * @param deps 設定と実行と作業項目の保存先、ファクトリーの外の状態、着手と同じ印と結果の置き場、時刻、ログインを読む時間の上限。
 * @returns 設定、ログイン、利用の上限、進行中の作業項目、着手しない理由、確認待ちの数、直す回数の上限、着手できない印を返す関数。
 */
export function createGetFactory(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly status: Pick<
    FactoryStatus,
    "login" | "loginCommand" | "lastRateLimit"
  >;
  readonly runs: Pick<RunRepository, "findRunning">;
  readonly workItems: Pick<WorkItemRepository, "findById" | "countByStatus">;
  readonly blocks: StartBlocks;
  readonly state: Pick<StartState, "lastIdleReason">;
  readonly clock: Clock;
  /** ログインを読むのを諦めるミリ秒。画面の応答が間に合う長さにする。 */
  readonly loginTimeoutMs: number;
}): GetFactory {
  let cached: { readonly login: LoginStatus; readonly readAt: number } | null =
    null;

  async function readLogin(): Promise<LoginStatus> {
    if (
      cached !== null &&
      deps.clock.now().getTime() - cached.readAt < LOGIN_CACHE_MS
    ) {
      return cached.login;
    }
    const login = await deps.status.login(deps.loginTimeoutMs);
    cached = { login, readAt: deps.clock.now().getTime() };
    return login;
  }

  function findRunning(): Factory["running"] {
    const run = deps.runs.findRunning();
    const item =
      run === undefined ? undefined : deps.workItems.findById(run.workItemId);
    return item === undefined
      ? null
      : { id: item.id, number: item.number, title: item.title };
  }

  return async () => ({
    settings: deps.settings.get(),
    login: { ...(await readLogin()), command: deps.status.loginCommand() },
    usage: deps.status.lastRateLimit()?.info ?? null,
    running: findRunning(),
    idleReason: deps.state.lastIdleReason(),
    inReviewCount: deps.workItems.countByStatus("in_review"),
    fixLimit: MAX_FIXES,
    blocked: deps.blocks.list(),
  });
}
