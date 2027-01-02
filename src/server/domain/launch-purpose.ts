import type { AgentEffort } from "@/server/domain/agent-model";
import { isCodexModel } from "@/server/domain/codex-model";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type { LaunchModel } from "@/server/domain/launch-model";

const LAUNCH_PURPOSES = [
  "build",
  "plan",
  "review",
  "text",
  "readiness",
] as const;

/**
 * エージェントの起動の目的。モデルと effort を、目的ごとに選ぶ単位である。
 *
 * 画面が使う作業の名前で分ける。起動に渡す道具の違い(`AgentSession` の `work`、`read`、`answer`)では分けない。
 * 目的は、起動を呼ぶ側が、そのつど決めて渡す。道具の違いや、起動の名前(`LaunchLabel`)からは決めない。
 * 渡さずに起動できないので、新しい起動を足すときは、目的を決めることになる。
 *
 * - `build`: 基本。実装、直し(検証の失敗、修正依頼、衝突の解消の作業を含む)、調査(作業と報告)。ほかの目的に当たらない作業は、すべてここである。上書きを持たない
 * - `plan`: 要件と設計。役割を持つセッションが、読む起動と、文書を書く起動と、設計を要点にまとめる起動
 * - `review`: レビュー。PR 前のレビューの役割を持つセッションと、レビューのタスクの実行のすべての起動
 * - `text`: PR の本文と回答。PR の題と本文、初期設定の PR の文、修正依頼への答え、指摘への返信
 * - `readiness`: 進め方の判断。実行の外で、着手の前のパターンの判断、CI の失敗の原因の判断、入力待ちの要点、タスクの説明の要点に、1回ずつ起動する。CLI と MCP から頼む、登録の前の確かめも、この目的で起動する
 *
 * アシスタントは、含まない。基本のモデルと effort で、別の口(`AssistantAgent`)から起動するためである。
 */
export type LaunchPurpose = (typeof LAUNCH_PURPOSES)[number];

/** 実行の中の起動の目的。`readiness` は、実行の外で起動するので含まない。 */
export type RunLaunchPurpose = Exclude<LaunchPurpose, "readiness">;

/** 起動に渡す、モデルと effort の選び方。null は、渡さないこと。 */
export type LaunchChoice = {
  readonly model: LaunchModel | null;
  readonly effort: AgentEffort | null;
};

/** 目的ごとの選び方を決めるのに読む設定の項目。 */
export type LaunchChoiceSettings = Pick<
  FactorySettings,
  | "agentModel"
  | "agentEffort"
  | "reviewEffort"
  | "planModel"
  | "reviewModel"
  | "textModel"
  | "readinessModel"
>;

/**
 * 起動の目的に使う、モデルと effort を決める。
 *
 * モデルは、目的の上書きがあればそれを、なければ基本(`agentModel`)を使う。
 * `build` は上書きを持たず、いつも基本である。
 * effort は、`review` だけが上書き(`reviewEffort`)を持つ。ほかの目的は、いつも `agentEffort` である。
 * effort の上書きは、基本が空でも使う。レビューの起動は、ほかの目的の起動とセッションを分けるので、続けた起動の間で値が変わらないためである。
 * 選んだ値が空なら、渡さない。
 *
 * @param settings 設定。実行の中の起動は、実行が始まったときに写した設定を渡す。
 * @param purpose 起動の目的。
 * @returns 渡す別名と effort。渡さないものは null。
 */
export function launchChoiceOf(
  settings: LaunchChoiceSettings,
  purpose: LaunchPurpose,
): LaunchChoice {
  const { agentEffort, reviewEffort } = settings;
  return {
    model: modelOf(settings, purpose),
    effort: purpose === "review" ? (reviewEffort ?? agentEffort) : agentEffort,
  };
}

/** エージェントを動かす CLI のうち、使うもの。 */
export type UsedClis = {
  readonly claude: boolean;
  readonly codex: boolean;
};

/**
 * 設定が、どれかの目的に codex のモデルを選んでいるか。選んでいれば、codex のログインが要る。
 *
 * @param settings 設定。
 */
export function choosesCodex(settings: LaunchChoiceSettings): boolean {
  return LAUNCH_PURPOSES.some((purpose) =>
    isCodexModel(modelOf(settings, purpose)),
  );
}

function modelOf(
  settings: LaunchChoiceSettings,
  purpose: LaunchPurpose,
): LaunchModel | null {
  switch (purpose) {
    case "build":
      return settings.agentModel;
    case "plan":
      return settings.planModel ?? settings.agentModel;
    case "review":
      return settings.reviewModel ?? settings.agentModel;
    case "text":
      return settings.textModel ?? settings.agentModel;
    case "readiness":
      return settings.readinessModel ?? settings.agentModel;
  }
}
