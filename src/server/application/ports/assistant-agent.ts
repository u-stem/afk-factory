import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { AgentEffort } from "@/server/domain/agent-model";
import type { AssistantToolUse } from "@/server/domain/assistant";
import type { LaunchModel } from "@/server/domain/launch-model";

/** 1つの質問に答えさせる起動。 */
export type AssistantRequest = {
  /** 作業のフォルダの絶対パス。使い捨ての空のフォルダを渡す。設定のファイルも、ここに書く。 */
  readonly cwd: string;
  /** 答え方の決まりと、使い方のページ。質問によって変わらない。 */
  readonly systemPrompt: string;
  readonly prompt: string;
  /** 道具の入口の、この質問の接続の値。 */
  readonly token: string;
  /** 渡すモデル。null なら渡さない。codex のモデルなら、claude ではなく codex を起こす。 */
  readonly model: LaunchModel | null;
  readonly effort: AgentEffort | null;
  readonly budgetUsd: number;
  readonly timeoutMs: number;
};

/**
 * 答えている間に起きたこと。
 *
 * - `text`: 書かれた文字の続き
 * - `answer`: 書き終えた答えの全文。それまでの文字と置き換える。途中で書き直すと、`text` をつないだものと違うことがある。codex は、文を書き終えるたびに届ける
 */
export type AssistantAgentEvent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "answer"; readonly text: string }
  | AssistantToolUse;

/**
 * 終わり方。
 *
 * - `completed`: 答え終えた
 * - `wrong_tools`: 渡したつもりの道具と、起動した claude の道具が違うので、止めた。codex は、持つ道具を知らせないので、返さない
 * - `stopped`: 合図か、サーバーの終わりで止めた
 * - `error`: 起動できなかったか、結果を返さずに終わった
 */
export type AssistantOutcome = {
  readonly kind:
    | "completed"
    | "usage_limited"
    | "timed_out"
    | "budget_exceeded"
    | "wrong_tools"
    | "stopped"
    | "error";
  /** 使った金額(米ドル)。分からなければ null。 */
  readonly costUsd: number | null;
  /** 最後に知らされた利用の上限の状態。なければ null。 */
  readonly rateLimit: RateLimitInfo | null;
};

/** 質問に答えるエージェント。読むだけの道具のほかは、何も渡さない。 */
export interface AssistantAgent {
  /**
   * エージェントを1回起こし、書いた文字を、届くたびに伝える。
   *
   * claude は、呼び出しの中で同期に起こす。呼ぶ側が、起こす直前に確かめたことが、起動までに変わらないようにするため。
   * codex は、先に守りが効くかを確かめるので、起こすまでに数秒かかることがある。
   *
   * @param request 起動の値。
   * @param onEvent 起きたことを、起きた順に受ける関数。返した後は呼ばない。
   * @param signal 止める合図。出たら、子孫ごと止める。
   * @returns 終わり方。拒否はしない。
   */
  answer(
    request: AssistantRequest,
    onEvent: (event: AssistantAgentEvent) => void,
    signal: AbortSignal,
  ): Promise<AssistantOutcome>;
}
