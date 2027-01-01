import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type {
  AssistantAgentEvent,
  AssistantOutcome,
  AssistantRequest,
} from "@/server/application/ports/assistant-agent";
import { createAssistantRunner } from "@/server/infrastructure/agent/assistant-runner";
import { waitForPid } from "@/server/infrastructure/process/pid-file.test-support";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

const NOW = new Date("2026-12-23T09:00:00.000Z");

// 負荷が高くても、すぐ終わる偽の claude が間に合う長さ。眠り続ける偽の claude は、これより十分長く眠る。
const TIMEOUT_MS = 10_000;

const INIT = {
  type: "system",
  subtype: "init",
  session_id: "session-1",
  permissionMode: "dontAsk",
  tools: [
    "mcp__afk-assistant__search_docs",
    "mcp__afk-assistant__read_doc",
    "mcp__afk-assistant__read_work_item",
  ],
  mcp_servers: [{ name: "afk-assistant", status: "connected" }],
  plugins: [],
  skills: [],
  agents: [],
};

const RESULT = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "はい。",
  total_cost_usd: 0.02,
  session_id: "session-1",
};

function text(value: string) {
  return {
    type: "stream_event",
    event: {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: value },
    },
  };
}

function rateLimit(
  status: string,
  windows: Readonly<Record<string, unknown>> = {},
) {
  return {
    type: "rate_limit_event",
    rate_limit_info: {
      status,
      resetsAt: 1_800_000_000,
      rateLimitType: "five_hour",
      unifiedWindows: windows,
    },
  };
}

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "assistant-runner-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// `events` を出してから `after` を実行する偽の claude を置く。引数を `args` に、環境を `env` に、自分の pid を `pid` に書く。
function fakeClaude(events: readonly unknown[], after = ""): string {
  const stream = events.map((event) => `${JSON.stringify(event)}\n`).join("");
  writeFileSync(join(folder, "stream"), stream);
  const path = join(folder, "claude");
  placeFakeCommand(
    path,
    [
      `echo $$ > "${folder}/pid"`,
      `printf '%s\\0' "$@" > "${folder}/args"`,
      `/usr/bin/env > "${folder}/env"`,
      `[ /dev/stderr -ef /dev/null ] && echo closed > "${folder}/stderr"`,
      `/bin/cat "${folder}/stream"`,
      after,
    ].join("\n"),
  );
  return path;
}

const SLEEP = "/bin/sleep 60";

function request(overrides: Partial<AssistantRequest> = {}): AssistantRequest {
  return {
    cwd: folder,
    systemPrompt: "決まり",
    prompt: "今どう？",
    token: "token-1",
    model: null,
    effort: null,
    budgetUsd: 0.5,
    timeoutMs: TIMEOUT_MS,
    ...overrides,
  };
}

async function answer(
  command: string,
  options: {
    readonly request?: Partial<AssistantRequest>;
    readonly signal?: AbortSignal;
    readonly env?: Readonly<Record<string, string>>;
    readonly registry?: ReturnType<typeof createProcessRegistry>;
  } = {},
) {
  const events: AssistantAgentEvent[] = [];
  const runner = createAssistantRunner({
    command,
    loginDir: "/data/claude",
    emptyGhConfig: "/data/gh-empty",
    runsDir: "/data/runs",
    env: options.env ?? {
      PATH: "/usr/bin:/bin",
      HOME: "/home/me",
      GH_TOKEN: "secret",
      ANTHROPIC_API_KEY: "secret",
    },
    clock: { now: () => NOW },
    registry: options.registry ?? createProcessRegistry(),
    mcpUrl: () => "http://127.0.0.1:1/assistant-mcp",
  });
  const outcome = await runner.answer(
    request(options.request),
    (event) => events.push(event),
    options.signal ?? new AbortController().signal,
  );
  return { outcome, events };
}

function writtenArgs(): string[] {
  return readFileSync(join(folder, "args"), "utf8").split("\0").slice(0, -1);
}

function writtenEnv(): Set<string> {
  return new Set(readFileSync(join(folder, "env"), "utf8").split("\n"));
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// 止めた直後のプロセスは、親に回収されるまでシグナル 0 に応えるので、少しの間だけ待つ。
async function disappears(pid: number): Promise<boolean> {
  const giveUpAt = Date.now() + TIMEOUT_MS;
  while (isRunning(pid) && Date.now() < giveUpAt) await Bun.sleep(10);
  return !isRunning(pid);
}

describe("what the assistant is started with", () => {
  // 利用者の設定、組み込みの道具、ほかの MCP サーバーを断つ引数である。1つでも欠けると落ちるよう、並びごと比べる。
  test("is no tool but the three reading ones, and nothing of the user", async () => {
    await answer(fakeClaude([INIT, RESULT]));

    expect(writtenArgs()).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--mcp-config",
      `${folder}/mcp.json`,
      "--tools",
      "",
      "--allowedTools",
      "mcp__afk-assistant__search_docs,mcp__afk-assistant__read_doc,mcp__afk-assistant__read_work_item",
      "--permission-mode",
      "dontAsk",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--system-prompt-file",
      `${folder}/system-prompt.md`,
      "--max-budget-usd",
      "0.5",
      "--",
      "今どう？",
    ]);
  });

  test("is the chosen model and effort", async () => {
    await answer(fakeClaude([INIT, RESULT]), {
      request: { model: "haiku", effort: "low" },
    });

    expect(writtenArgs().slice(-6)).toEqual([
      "--model",
      "haiku",
      "--effort",
      "low",
      "--",
      "今どう？",
    ]);
  });

  test("is only the entry of the factory as an MCP server", async () => {
    await answer(fakeClaude([INIT, RESULT]));

    expect(JSON.parse(readFileSync(join(folder, "mcp.json"), "utf8"))).toEqual({
      mcpServers: {
        "afk-assistant": {
          type: "http",
          url: "http://127.0.0.1:1/assistant-mcp",
          headers: { Authorization: "Bearer token-1" },
        },
      },
    });
  });

  test("keeps the session value from other users of the Mac", async () => {
    await answer(fakeClaude([INIT, RESULT]));

    expect(statSync(join(folder, "mcp.json")).mode & 0o777).toBe(0o600);
  });

  test("is the system prompt in a file", async () => {
    await answer(fakeClaude([INIT, RESULT]));

    expect(readFileSync(join(folder, "system-prompt.md"), "utf8")).toBe(
      "決まり",
    );
  });

  test.each([
    "CLAUDE_CONFIG_DIR=/data/claude",
    "CLAUDE_CODE_DISABLE_CLAUDE_MDS=1",
    "CLAUDE_CODE_DISABLE_AUTO_MEMORY=1",
    "FORCE_PROMPT_CACHING_5M=1",
    "DISABLE_TELEMETRY=1",
    "DISABLE_ERROR_REPORTING=1",
    "ENABLE_TOOL_SEARCH=false",
    "CLAUDE_CODE_DISABLE_ATTACHMENTS=1",
    "CLAUDE_CODE_DISABLE_FILE_MENTIONS=1",
    "MISE_IGNORED_CONFIG_PATHS=/data/runs",
  ])("is the environment with %s", async (line) => {
    await answer(fakeClaude([INIT, RESULT]));

    expect(writtenEnv().has(line)).toBe(true);
  });

  // 質問の文を含みうるので、サーバーのログへ流さない。
  test("is an error output that goes nowhere", async () => {
    await answer(fakeClaude([INIT, RESULT]));

    expect(existsSync(join(folder, "stderr"))).toBe(true);
  });

  test.each(["GH_TOKEN=secret", "ANTHROPIC_API_KEY=secret"])(
    "is the environment without %s",
    async (line) => {
      await answer(fakeClaude([INIT, RESULT]));

      expect(writtenEnv().has(line)).toBe(false);
    },
  );
});

describe("what the assistant writes", () => {
  test("is passed on in the order it arrives", async () => {
    const call = {
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "mcp__afk-assistant__read_work_item",
            input: { number: 9 },
          },
        ],
      },
    };
    const { events } = await answer(
      fakeClaude([INIT, text("調べます"), call, text("はい"), RESULT]),
    );

    expect(events).toEqual([
      { type: "text", text: "調べます" },
      { type: "tool", tool: "read_work_item", number: 9 },
      { type: "text", text: "はい" },
      { type: "answer", text: "はい。" },
    ]);
  });

  test("is not passed on before the tools are checked", async () => {
    const { events } = await answer(fakeClaude([text("先"), INIT, RESULT]));

    expect(events).toEqual([{ type: "answer", text: "はい。" }]);
  });

  test("is not passed on after the end", async () => {
    const { events } = await answer(fakeClaude([INIT, RESULT, text("後")]));

    expect(events).toEqual([{ type: "answer", text: "はい。" }]);
  });

  test("is not a whole answer when it failed", async () => {
    const { events } = await answer(
      fakeClaude([INIT, { ...RESULT, is_error: true }]),
    );

    expect(events).toEqual([]);
  });
});

describe("how the assistant ends", () => {
  test("completes with the cost", async () => {
    const { outcome } = await answer(fakeClaude([INIT, RESULT]));

    expect(outcome).toEqual({
      kind: "completed",
      costUsd: 0.02,
      rateLimit: null,
    });
  });

  test.each<[string, readonly unknown[], AssistantOutcome["kind"]]>([
    [
      "the budget is used up",
      [INIT, { ...RESULT, subtype: "error_max_budget_usd", is_error: true }],
      "budget_exceeded",
    ],
    ["the agent fails", [INIT, { ...RESULT, is_error: true }], "error"],
    [
      "the usage limit is reached",
      [INIT, rateLimit("rejected")],
      "usage_limited",
    ],
    ["it exits without a result", [INIT], "error"],
    ["it never says what tools it has", [RESULT], "wrong_tools"],
    [
      "it has another tool",
      [{ ...INIT, tools: [...INIT.tools, "Read"] }, RESULT],
      "wrong_tools",
    ],
    [
      "it has a server of the user",
      [
        {
          ...INIT,
          mcp_servers: [...INIT.mcp_servers, { name: "mail", status: "x" }],
        },
        RESULT,
      ],
      "wrong_tools",
    ],
  ])("tells that %s", async (_case, events, kind) => {
    expect((await answer(fakeClaude(events))).outcome.kind).toBe(kind);
  });

  test("tells that the command is missing", async () => {
    expect((await answer(join(folder, "none"))).outcome.kind).toBe("error");
  });

  test("tells that the command is missing when there is no PATH", async () => {
    expect((await answer("claude", { env: {} })).outcome.kind).toBe("error");
  });

  test("tells that the folder is gone", async () => {
    const command = fakeClaude([INIT, RESULT]);

    expect(
      (await answer(command, { request: { cwd: join(folder, "none") } }))
        .outcome.kind,
    ).toBe("error");
  });

  test("keeps the usage windows of every report", async () => {
    const window = { utilization: 0.3, resetsAt: 1_800_000_000 };
    const { outcome } = await answer(
      fakeClaude([
        INIT,
        rateLimit("allowed", { five_hour: window }),
        rateLimit("allowed", { seven_day: window }),
        RESULT,
      ]),
    );

    expect(outcome.rateLimit?.windows.map(({ key }) => key)).toEqual([
      "five_hour",
      "seven_day",
    ]);
  });
});

describe("how the assistant is stopped", () => {
  test("stops the process when the time is over", async () => {
    const { outcome } = await answer(fakeClaude([INIT], SLEEP), {
      request: { timeoutMs: 1000 },
    });

    expect([
      outcome.kind,
      await disappears(await waitForPid(join(folder, "pid"))),
    ]).toEqual(["timed_out", true]);
  });

  test("stops the process at once when it has another tool", async () => {
    const init = { ...INIT, tools: [...INIT.tools, "Read"] };
    const { outcome } = await answer(fakeClaude([init], SLEEP));

    expect([
      outcome.kind,
      await disappears(await waitForPid(join(folder, "pid"))),
    ]).toEqual(["wrong_tools", true]);
  });

  // 残ると、何も動いていないことを待つ更新が、始まらなくなる。
  test("is not counted as running after the answer", async () => {
    const registry = createProcessRegistry();
    await answer(fakeClaude([INIT, RESULT]), { registry });

    expect(registry.activeCount()).toBe(0);
  });

  test("stops the process when the signal comes", async () => {
    const abort = new AbortController();
    const answered = answer(fakeClaude([INIT], SLEEP), {
      signal: abort.signal,
    });
    const pid = await waitForPid(join(folder, "pid"));
    abort.abort();

    expect([(await answered).outcome.kind, await disappears(pid)]).toEqual([
      "stopped",
      true,
    ]);
  });

  test("starts nothing when the signal came before", async () => {
    const { outcome } = await answer(fakeClaude([INIT, RESULT]), {
      signal: AbortSignal.abort(),
    });

    expect([outcome.kind, existsSync(join(folder, "mcp.json"))]).toEqual([
      "stopped",
      false,
    ]);
  });

  test("stops with the server", async () => {
    const registry = createProcessRegistry();
    const answered = answer(fakeClaude([INIT], SLEEP), { registry });
    registry.stopAll();

    expect((await answered).outcome.kind).toBe("stopped");
  });

  test("does not wait for a child that keeps the output open", async () => {
    const command = fakeClaude([INIT], `${SLEEP} & echo $! > "${folder}/left"`);
    const { outcome } = await answer(command);

    expect([
      outcome.kind,
      existsSync(join(folder, "left")) &&
        (await disappears(await waitForPid(join(folder, "left")))),
    ]).toEqual(["error", true]);
  });
});
