import type { AgentEffort, AgentModelAlias } from "@/server/domain/agent-model";
import type { FactorySettings } from "@/server/domain/factory-settings";

/**
 * エージェントの起動の種類。モデルと effort を、種類ごとに選ぶ単位である。
 *
 * 起動の名前(`LaunchLabel`)では分けない。1つの名前が、種類の違う起動をまたぐため。
 * 種類は、起動を作る入口(`AgentSession` の3つの方法と、登録の前の確かめ)で決まる。
 *
 * - `work`: 実装と直し。道具をすべて渡す(`AgentSession.work`)
 * - `read`: 読みと判定。読む道具だけを渡す(`AgentSession.read`)
 * - `answer`: 文を書く。道具を渡さず、形に沿った答えを書かせる(`AgentSession.answer`)
 * - `readiness`: 登録の前の確かめ。実行の外で、項目を足す前に1回起動する
 */
export type LaunchKind = "work" | "read" | "answer" | "readiness";

/** 起動に渡す、モデルと effort の選び方。null は、渡さないこと。 */
export type LaunchChoice = {
  readonly model: AgentModelAlias | null;
  readonly effort: AgentEffort | null;
};

/** 起動の種類ごとの選び方を決めるのに読む設定の項目。 */
export type LaunchChoiceSettings = Pick<
  FactorySettings,
  | "agentModel"
  | "agentEffort"
  | "readModel"
  | "readEffort"
  | "answerModel"
  | "answerEffort"
  | "readinessModel"
  | "readinessEffort"
>;

/**
 * 起動の種類に使う、モデルと effort を決める。
 *
 * 種類の上書きがあればそれを、なければ全体の選び方(`agentModel`、`agentEffort`)を使う。
 * `work` は上書きを持たず、いつも全体の選び方である。
 * 全体の選び方が空なら、どの種類も何も渡さない。
 *
 * @param settings 設定。実行の中の起動は、実行が始まったときに写した設定を渡す。
 * @param kind 起動の種類。
 * @returns 渡す別名と effort。渡さないものは null。
 */
export function launchChoiceOf(
  settings: LaunchChoiceSettings,
  kind: LaunchKind,
): LaunchChoice {
  switch (kind) {
    case "work":
      return { model: settings.agentModel, effort: settings.agentEffort };
    case "read":
      return {
        model: settings.readModel ?? settings.agentModel,
        effort: settings.readEffort ?? settings.agentEffort,
      };
    case "answer":
      return {
        model: settings.answerModel ?? settings.agentModel,
        effort: settings.answerEffort ?? settings.agentEffort,
      };
    case "readiness":
      return {
        model: settings.readinessModel ?? settings.agentModel,
        effort: settings.readinessEffort ?? settings.agentEffort,
      };
  }
}
