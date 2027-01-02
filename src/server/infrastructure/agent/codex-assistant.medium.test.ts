import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import type {
  AssistantAgentEvent,
  AssistantRequest,
} from "@/server/application/ports/assistant-agent";
import { createCodexAssistant } from "@/server/infrastructure/agent/codex-assistant";
import type { CodexRequest } from "@/server/infrastructure/agent/codex-runner";

let folder: string;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "codex-assistant-")));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const COMPLETED: AgentOutcome = {
  kind: "completed",
  sessionId: "session",
  totalCostUsd: 0.02,
  resultText: "The answer.",
  structuredOutput: undefined,
  durationMs: 1,
  rateLimit: null,
};

const failed = (
  kind: Exclude<AgentOutcome["kind"], "completed" | "extension_mismatch">,
): AgentOutcome => ({
  kind,
  sessionId: null,
  totalCostUsd: 0.01,
  detail: "why",
  durationMs: 1,
  rateLimit: null,
});

// codex を動かす代わりに、`during` を呼んで、決めた終わり方を返す。
async function answer(
  outcome: AgentOutcome = COMPLETED,
  during: (request: CodexRequest) => void = () => {},
  overrides: Partial<AssistantRequest> = {},
  controller = new AbortController(),
) {
  const requests: CodexRequest[] = [];
  const events: AssistantAgentEvent[] = [];
  const assistant = createCodexAssistant(
    {
      run: async (request) => {
        requests.push(request);
        request.onInit({
          sessionId: "session",
          claudeCodeVersion: null,
          model: request.model,
        });
        during(request);
        return outcome;
      },
    },
    () => "http://127.0.0.1:1/assistant-mcp",
  );
  const ending = await assistant.answer(
    {
      cwd: folder,
      systemPrompt: "MARK-RULES",
      prompt: "How?",
      token: "a-token",
      model: "gpt-6-luna",
      effort: "low",
      budgetUsd: 0.5,
      timeoutMs: 60_000,
      ...overrides,
    },
    (event) => events.push(event),
    controller.signal,
  );
  return { ending, events, requests };
}

describe("an answer of codex", () => {
  test("is asked for without a record of the session or a log, and only to read", async () => {
    const { requests } = await answer();

    expect(requests).toMatchObject([
      {
        prompt: "How?",
        model: "gpt-6-luna",
        effort: "low",
        budgetUsd: 0.5,
        timeoutMs: 60_000,
        persistSession: false,
        logFile: null,
        readOnly: true,
      },
    ]);
  });

  test("gets its rules and the entry of its tools", async () => {
    let read: unknown[] = [];
    await answer(COMPLETED, ({ extensionDir }) => {
      read = [
        readFileSync(join(extensionDir, "instructions.read.md"), "utf8"),
        JSON.parse(
          readFileSync(join(extensionDir, "mcp.read-only.json"), "utf8"),
        ),
      ];
    });

    expect(read).toEqual([
      "MARK-RULES",
      {
        mcpServers: {
          "afk-assistant": {
            url: "http://127.0.0.1:1/assistant-mcp",
            headers: { Authorization: "Bearer a-token" },
          },
        },
      },
    ]);
  });

  // 接続の値のファイルを、シェルに読ませないため。
  test("works in a folder that holds nothing", async () => {
    let held: string[] = ["not read"];
    await answer(COMPLETED, ({ cwd }) => {
      held = readdirSync(cwd);
    });

    expect(held).toEqual([]);
  });

  test("tells each text and each tool as it comes, and the whole answer at the end", async () => {
    const { events } = await answer(COMPLETED, ({ onItem }) => {
      const say = { type: "agent_message", id: "i0", text: "I look." } as const;
      const read = {
        type: "mcp_tool_call",
        id: "i1",
        server: "afk-assistant",
        tool: "read_work_item",
        arguments: { number: 12 },
        result: null,
        error: null,
        status: "",
      } as const;
      onItem?.("started", say);
      onItem?.("completed", say);
      onItem?.("started", read);
      onItem?.("completed", read);
    });

    expect(events).toEqual([
      { type: "answer", text: "I look." },
      { type: "tool", tool: "read_work_item", number: 12 },
      { type: "answer", text: "The answer." },
    ]);
  });

  test("ends with what it cost", async () => {
    expect((await answer()).ending).toEqual({
      kind: "completed",
      costUsd: 0.02,
      rateLimit: null,
    });
  });

  test.each([
    ["usage_limited", "usage_limited"],
    ["timed_out", "timed_out"],
    ["budget_exceeded", "budget_exceeded"],
    ["sandbox_failed", "error"],
    ["error", "error"],
  ] as const)("ends after %s with %s", async (kind, ending) => {
    expect((await answer(failed(kind))).ending.kind).toBe(ending);
  });

  test("has no cost when the extension did not match", async () => {
    const mismatch: AgentOutcome = {
      kind: "extension_mismatch",
      sessionId: null,
      mismatches: [],
      durationMs: 1,
    };

    expect((await answer(mismatch)).ending).toEqual({
      kind: "error",
      costUsd: null,
      rateLimit: null,
    });
  });

  test("is stopped when the person gave up while it worked", async () => {
    const controller = new AbortController();
    const { ending } = await answer(
      failed("error"),
      () => controller.abort(),
      {},
      controller,
    );

    expect(ending.kind).toBe("stopped");
  });

  test("does not start when the person already gave up", async () => {
    const controller = new AbortController();
    controller.abort();
    const { ending, requests } = await answer(
      COMPLETED,
      undefined,
      {},
      controller,
    );

    expect([ending.kind, requests]).toEqual(["stopped", []]);
  });

  test("does not start with a model of claude", async () => {
    const { ending, requests } = await answer(COMPLETED, undefined, {
      model: "opus",
    });

    expect([ending.kind, requests]).toEqual(["error", []]);
  });
});
