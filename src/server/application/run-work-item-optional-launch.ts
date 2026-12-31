import { RunStopped } from "@/server/application/run-control";
import {
  limitStopOf,
  RunFailure,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import type { LimitStopReason } from "@/server/domain/stage-cap";

/**
 * 結果がなくても実行を進める起動(本文の確認と、設計の図解)の例外を、理由にする。
 *
 * 止める合図(`RunStopped`)と、拡張のファイルの食い違い(`extension_mismatch`)は、飲み込まずに投げ直す。
 * 予期した止まりは、ログに理由だけを残し、エージェントの文は残さない。
 * 想定しない例外は、そのままログの口に渡す。文字列にすると、内部エラーに数えられず、保存先の例外の文もログに出る。
 *
 * @param error 起動が投げた例外。
 * @returns 終えられなかった理由と、ログの口に渡す値。
 */
export function optionalLaunchFailure(error: unknown): {
  readonly reason: LimitStopReason | "usage_limited" | "agent_error";
  readonly log: unknown;
} {
  if (
    error instanceof RunStopped ||
    (error instanceof RunFailure && error.kind === "extension_mismatch")
  ) {
    throw error;
  }
  const limit = limitStopOf(error);
  if (limit !== undefined) return { reason: limit, log: `reason=${limit}` };
  if (error instanceof UsageLimitReached) {
    return { reason: "usage_limited", log: "reason=usage_limited" };
  }
  if (error instanceof RunFailure) {
    return {
      reason: "agent_error",
      log: `reason=agent_error kind=${error.kind}`,
    };
  }
  return { reason: "agent_error", log: error };
}
