import type { AgentRunner } from "@/server/application/ports/agent-runner";
import { isCodexModel } from "@/server/domain/codex-model";
import type { CodexRunner } from "@/server/infrastructure/agent/codex-runner";

/**
 * 渡されたモデルで、claude か codex のどちらかを起動する `AgentRunner` を作る。
 *
 * モデルを選ばない起動は、claude で動かす。
 *
 * @param runners 起動する部品。
 * @returns エージェントの ports。
 */
export function createRunnerByModel(runners: {
  readonly claude: AgentRunner;
  readonly codex: CodexRunner;
}): AgentRunner {
  return {
    run(request) {
      const { model } = request;
      return isCodexModel(model)
        ? runners.codex.run({ ...request, model })
        : runners.claude.run(request);
    },
  };
}
