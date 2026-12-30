/**
 * 本物の起動引数(`claudeArgs`)を作るための、エージェントの起動の値。
 *
 * 偽の claude の引数の読みを、本物が渡す引数に結ぶテストが使う。手で書いた引数の写しを持たないため。
 */

import type { AgentRequest } from "@/server/application/ports/agent-runner";
import { ON_MAC } from "@/server/domain/run-place";

/**
 * 作業の起動の値を作る。省いた値は、道具と権限を持つ、ふつうの作業の起動になる。
 *
 * @param overrides 書き換える値。
 * @returns 起動の値。`extensionDir` は `/ext`、プロンプトは `do the work`、使える金額は10ドルである。
 */
export function agentRequest(
  overrides: Partial<AgentRequest> = {},
): AgentRequest {
  return {
    cwd: "/work",
    place: ON_MAC,
    prompt: "do the work",
    extensionDir: "/ext",
    audience: "work",
    expected: {
      tools: ["Task", "Bash", "Read"],
      disallowedTools: ["Bash(git push:*)", "Bash(gh:*)"],
      mcpServers: [],
      pluginName: "afk",
      skills: [],
      agents: [],
      permissionMode: "bypassPermissions",
    },
    model: null,
    effort: null,
    budgetUsd: 10,
    timeoutMs: 60_000,
    resumeSessionId: null,
    persistSession: true,
    jsonSchema: null,
    readOnly: false,
    logFile: "/work/log",
    launchLabel: null,
    launchKey: null,
    onInit: () => undefined,
    telemetry: null,
    signal: new AbortController().signal,
    ...overrides,
  };
}
