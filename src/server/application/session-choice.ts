import type { RunLaunchRepository } from "@/server/application/ports/run-launch-repository";
import { isCodexModel } from "@/server/domain/codex-model";
import { continuedModelOf } from "@/server/domain/launch-model";
import {
  type LaunchChoice,
  launchChoiceOf,
  type LaunchChoiceSettings,
  type RunLaunchPurpose,
} from "@/server/domain/launch-purpose";

/**
 * 実行の中の次の起動に渡す、モデルと effort を決める。
 *
 * 新しいセッションは、設定のとおりにする。続けるセッションは、始めた CLI のまま続ける(`continuedModelOf`)。
 *
 * @param runLaunches 起動の記録。
 * @param settings 設定。
 * @param session 実行と、続けるセッションの ID。まだ始めていなければ null。
 * @param purpose 起動の目的。
 * @returns 渡すモデルと effort。
 */
export function sessionChoiceOf(
  runLaunches: Pick<RunLaunchRepository, "findLastOfSession">,
  settings: LaunchChoiceSettings,
  session: { readonly runId: string; readonly sessionId: string | null },
  purpose: RunLaunchPurpose,
): LaunchChoice {
  const choice = launchChoiceOf(settings, purpose);
  const { runId, sessionId } = session;
  if (sessionId === null) return choice;
  const begun = runLaunches.findLastOfSession(runId, sessionId);
  return {
    ...choice,
    model: continuedModelOf(choice.model, begun?.requestedModel ?? null),
  };
}

/**
 * 会話を、codex で進めているか。会話は、始めた CLI のまま続くので、どの起動も同じ答えになる。
 *
 * @param runLaunches 起動の記録。
 * @param session 実行と、セッションの ID。まだ始めていなければ null。
 */
export function beganOnCodex(
  runLaunches: Pick<RunLaunchRepository, "findLastOfSession">,
  session: { readonly runId: string; readonly sessionId: string | null },
): boolean {
  const { runId, sessionId } = session;
  if (sessionId === null) return false;
  const last = runLaunches.findLastOfSession(runId, sessionId);
  return last !== undefined && isCodexModel(last.requestedModel);
}
