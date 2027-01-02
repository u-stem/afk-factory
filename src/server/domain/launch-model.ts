import {
  type AgentModelAlias,
  isAgentModelAlias,
} from "@/server/domain/agent-model";
import { type CodexModel, isCodexModel } from "@/server/domain/codex-model";

/** 起動に渡せるモデル。別名(`AgentModelAlias`)は claude を、ほかは codex を動かす(`createRunnerByModel`)。 */
export type LaunchModel = AgentModelAlias | CodexModel;

/**
 * 2つのモデルを、同じ CLI で動かすか。
 *
 * @param a 比べるモデル。
 * @param b 比べるモデル。
 */
export function sameCli(a: LaunchModel, b: LaunchModel): boolean {
  return isCodexModel(a) === isCodexModel(b);
}

/**
 * 始まっているセッションを続ける起動の、モデルを決める。
 *
 * セッションは、始めた CLI でしか続けられない。一時停止の間に、設定が別の CLI のモデルへ変わっても、始めた CLI で続ける。
 * codex は、始めたモデルのまま続ける。金額を、セッションの合計のトークン数から換算するので、途中でモデルを替えると、前の分まで新しい価格で数えるため。
 *
 * @param chosen 今の設定で選んだモデル。null は、渡さないこと。
 * @param begun そのセッションの、直前の起動に頼んだモデル。頼まなかったか、記録がなければ null で、どちらも claude である。
 * @returns 渡すモデル。渡さないなら null。
 */
export function continuedModelOf(
  chosen: LaunchModel | null,
  begun: string | null,
): LaunchModel | null {
  if (isCodexModel(begun)) return begun;
  if (!isCodexModel(chosen)) return chosen;
  return isAgentModelAlias(begun) ? begun : null;
}
