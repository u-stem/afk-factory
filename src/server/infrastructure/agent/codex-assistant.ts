import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import type {
  AssistantAgent,
  AssistantAgentEvent,
  AssistantOutcome,
} from "@/server/application/ports/assistant-agent";
import { ASSISTANT_SERVER_NAME } from "@/server/domain/assistant-tools";
import { isCodexModel } from "@/server/domain/codex-model";
import {
  INSTRUCTION_FILES,
  MCP_READ_ONLY_FILE,
} from "@/server/domain/extension";
import { ON_MAC } from "@/server/domain/run-place";
import { toolEvents } from "@/server/infrastructure/agent/assistant-stream";
import type { CodexItem } from "@/server/infrastructure/agent/codex-events";
import type { CodexRunner } from "@/server/infrastructure/agent/codex-runner";

// 出力の項目から、答えの文と、道具の呼び出しを読む。
// 文は、書き終えたものが1つずつ届く。答えは最後の文なので、届くたびに、前の文と置き換える。
function eventsOf(
  phase: "started" | "completed",
  item: CodexItem,
): readonly AssistantAgentEvent[] {
  if (phase === "completed" && item.type === "agent_message") {
    return [{ type: "answer", text: item.text }];
  }
  return phase === "started" && item.type === "mcp_tool_call"
    ? toolEvents({
        name: `mcp__${item.server}__${item.tool}`,
        input: item.arguments,
      })
    : [];
}

// 起動の終わり方を、アシスタントの終わり方にする。止めた起動は、codex では、ほかの失敗と同じ `error` で返る。
function endingOf(
  outcome: AgentOutcome,
  signal: AbortSignal,
): AssistantOutcome["kind"] {
  switch (outcome.kind) {
    case "completed":
    case "usage_limited":
    case "timed_out":
    case "budget_exceeded":
      return outcome.kind;
    default:
      return signal.aborted ? "stopped" : "error";
  }
}

/**
 * Codex で質問に答える `AssistantAgent` を作る。
 *
 * 渡す道具は、claude と同じ、読むだけの3つである。シェルは外せないので、読むだけの守りで、空のフォルダのほかを読ませない。
 * 起動が読むファイルは、使い捨ての場所に書く。コマンドが動くのは、その中の空のフォルダなので、接続の値は読めない。
 * 途中の文字は届かないので、文を書き終えるたびに伝える。
 * 利用の枠は知らせない。質問を残さないよう、セッションの記録を書かせないためである。
 *
 * @param codex Codex を動かすもの。
 * @param mcpUrl 道具の入口の URL。ポートは待ち受けを始めた後に決まるので、起こすときに読む。
 * @returns エージェントの ports。渡すモデルは、codex のものに限る。
 */
export function createCodexAssistant(
  codex: CodexRunner,
  mcpUrl: () => string,
): AssistantAgent {
  return {
    async answer(request, onEvent, signal) {
      const ended = (
        kind: AssistantOutcome["kind"],
        costUsd: number | null = null,
      ): AssistantOutcome => ({ kind, costUsd, rateLimit: null });
      if (signal.aborted) return ended("stopped");
      const { model, cwd } = request;
      if (!isCodexModel(model)) return ended("error");
      const empty = join(cwd, "empty");
      mkdirSync(empty);
      writeFileSync(join(cwd, INSTRUCTION_FILES.read), request.systemPrompt);
      writeFileSync(
        join(cwd, MCP_READ_ONLY_FILE),
        JSON.stringify({
          mcpServers: {
            [ASSISTANT_SERVER_NAME]: {
              url: mcpUrl(),
              headers: { Authorization: `Bearer ${request.token}` },
            },
          },
        }),
        { mode: 0o600 },
      );
      const outcome = await codex.run({
        cwd: empty,
        place: ON_MAC,
        prompt: request.prompt,
        extensionDir: cwd,
        audience: "read",
        expected: {
          tools: [],
          disallowedTools: [],
          mcpServers: [ASSISTANT_SERVER_NAME],
          pluginName: "",
          skills: [],
          agents: [],
          permissionMode: "",
        },
        model,
        effort: request.effort,
        budgetUsd: request.budgetUsd,
        timeoutMs: request.timeoutMs,
        resumeSessionId: null,
        persistSession: false,
        jsonSchema: null,
        readOnly: true,
        // 答えと、道具が返したタスクの中身を、ファイルに残さない。
        logFile: null,
        launchLabel: null,
        launchKey: null,
        onInit: () => {},
        telemetry: null,
        signal,
        onItem: (phase, item) => {
          eventsOf(phase, item).forEach(onEvent);
        },
      });
      if (outcome.kind === "completed") {
        onEvent({ type: "answer", text: outcome.resultText });
      }
      return ended(
        endingOf(outcome, signal),
        "totalCostUsd" in outcome ? outcome.totalCostUsd : null,
      );
    },
  };
}
