import type { AssistantAgent } from "@/server/application/ports/assistant-agent";
import { isCodexModel } from "@/server/domain/codex-model";

/**
 * 渡されたモデルで、claude か codex のどちらかに答えさせる `AssistantAgent` を作る。
 *
 * モデルを選ばない質問は、claude に答えさせる。
 *
 * @param agents 答えさせるもの。
 * @returns エージェントの ports。
 */
export function createAssistantByModel(agents: {
  readonly claude: AssistantAgent;
  readonly codex: AssistantAgent;
}): AssistantAgent {
  return {
    answer: (request, onEvent, signal) =>
      (isCodexModel(request.model) ? agents.codex : agents.claude).answer(
        request,
        onEvent,
        signal,
      ),
  };
}
