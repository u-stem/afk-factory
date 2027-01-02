import { expect, test } from "bun:test";

import type {
  AgentOutcome,
  AgentRequest,
} from "@/server/application/ports/agent-runner";
import { ON_MAC } from "@/server/domain/run-place";
import { createRunnerByModel } from "@/server/infrastructure/agent/runner-by-model";

const outcome = (detail: string): AgentOutcome => ({
  kind: "error",
  sessionId: null,
  totalCostUsd: null,
  detail,
  durationMs: 0,
  rateLimit: null,
});

const request = (model: AgentRequest["model"]): AgentRequest => ({
  cwd: "/w",
  place: ON_MAC,
  prompt: "go",
  extensionDir: "/e",
  audience: "read",
  expected: {
    tools: [],
    disallowedTools: [],
    mcpServers: [],
    pluginName: "afk",
    skills: [],
    agents: [],
    permissionMode: "default",
  },
  model,
  effort: null,
  budgetUsd: 1,
  timeoutMs: 1,
  resumeSessionId: null,
  persistSession: true,
  jsonSchema: null,
  readOnly: true,
  logFile: "/l",
  launchLabel: null,
  launchKey: null,
  onInit: () => {},
  telemetry: null,
  signal: new AbortController().signal,
});

const runner = createRunnerByModel({
  claude: { run: async () => outcome("claude") },
  codex: { run: async () => outcome("codex") },
});

test.each([
  ["gpt-6.2-sol", "codex"],
  ["opus", "claude"],
  [null, "claude"],
] as const)("starts the CLI of the model %p", async (model, cli) => {
  expect(await runner.run(request(model))).toHaveProperty("detail", cli);
});
