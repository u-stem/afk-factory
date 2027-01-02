import { expect, test } from "bun:test";

import type {
  AssistantAgent,
  AssistantRequest,
} from "@/server/application/ports/assistant-agent";
import { createAssistantByModel } from "@/server/infrastructure/agent/assistant-by-model";

const agent = (costUsd: number): AssistantAgent => ({
  answer: async () => ({ kind: "completed", costUsd, rateLimit: null }),
});

const assistant = createAssistantByModel({ claude: agent(1), codex: agent(2) });

const request = (model: AssistantRequest["model"]): AssistantRequest => ({
  cwd: "/w",
  systemPrompt: "rules",
  prompt: "q",
  token: "t",
  model,
  effort: null,
  budgetUsd: 1,
  timeoutMs: 1,
});

test.each([
  ["gpt-6-luna", 2],
  ["opus", 1],
  [null, 1],
] as const)("asks the agent of the model %p", async (model, costUsd) => {
  const { signal } = new AbortController();
  expect(
    await assistant.answer(request(model), () => {}, signal),
  ).toHaveProperty("costUsd", costUsd);
});
