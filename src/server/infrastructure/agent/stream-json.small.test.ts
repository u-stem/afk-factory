import { describe, expect, test } from "bun:test";

import {
  isUsageLimited,
  judgeResult,
  parseStreamLine,
  parseToolActivity,
  toInitEvent,
  toRateLimit,
  usedModelsOf,
} from "@/server/infrastructure/agent/stream-json";

// 実物(claude 2.1.340)と同じ項目名を持つ、最小の行。知らない項目も混ぜ、読み飛ばすことを確かめる。
const INIT = {
  type: "system",
  subtype: "init",
  session_id: "session-1",
  cwd: "/work",
  model: "sonnet",
  claude_code_version: "2.1.348",
  permissionMode: "bypassPermissions",
  tools: ["Bash", "Read"],
  mcp_servers: [{ name: "docs", status: "connected" }],
  plugins: [{ name: "afk", path: "/ext/plugin", source: "afk@inline" }],
  skills: ["afk:review", "debug"],
  agents: ["afk:planner", "Explore"],
};

const RATE_LIMIT = {
  type: "rate_limit_event",
  rate_limit_info: {
    status: "allowed",
    resetsAt: 1_800_000_000,
    rateLimitType: "five_hour",
    unifiedWindows: {
      five_hour: { utilization: 0.34, resetsAt: 1_800_000_000, status: "ok" },
      seven_day: { utilization: 0.04, resetsAt: 1_800_500_000 },
    },
  },
  session_id: "session-1",
};

// 週の枠だけを持つアカウントで、claude 2.1.340 が出した実物の形。
const WEEKLY_ONLY = {
  type: "rate_limit_event",
  rate_limit_info: {
    status: "allowed",
    resetsAt: 1_796_889_600,
    rateLimitType: "seven_day",
    overageStatus: "rejected",
    overageDisabledReason: "org_level_disabled",
    isUsingOverage: false,
    unifiedWindows: {
      seven_day: {
        utilization: 0.66,
        resetsAt: 1_796_889_600,
        status: "allowed",
      },
    },
  },
  session_id: "session-1",
};

const SUCCESS = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "Done.",
  duration_ms: 796,
  total_cost_usd: 0.25,
  session_id: "session-1",
  errors: null,
  usage: { input_tokens: 2 },
};

const BUDGET_EXCEEDED = {
  type: "result",
  subtype: "error_max_budget_usd",
  is_error: true,
  total_cost_usd: 1.5,
  session_id: "session-1",
  errors: ["Reached the maximum budget"],
};

function line(value: unknown): string {
  return JSON.stringify(value);
}

describe("parseStreamLine", () => {
  test("reads the init event", () => {
    expect(parseStreamLine(line(INIT))).toMatchObject({
      type: "system",
      subtype: "init",
      session_id: "session-1",
    });
  });

  test("reads the rate limit event", () => {
    expect(parseStreamLine(line(RATE_LIMIT))).toMatchObject({
      type: "rate_limit_event",
    });
  });

  test.each([
    ["success", SUCCESS],
    ["budget exceeded", BUDGET_EXCEEDED],
  ])("reads the result event (%s)", (_case, event) => {
    expect(parseStreamLine(line(event))).toMatchObject({ type: "result" });
  });

  test.each([
    [
      "permission denied",
      line({
        type: "system",
        subtype: "permission_denied",
        tool_name: "Bash",
        session_id: "session-1",
      }),
    ],
    ["assistant message", line({ type: "assistant", message: {} })],
    ["init without tools", line({ ...INIT, tools: undefined })],
    ["result without a cost", line({ ...SUCCESS, total_cost_usd: undefined })],
    [
      "rate limit without a status",
      line({ type: "rate_limit_event", rate_limit_info: { resetsAt: 1 } }),
    ],
    ["broken JSON", '{"type":"result"'],
    ["empty line", ""],
    ["not an object", "[]"],
  ])("ignores a line it does not read (%s)", (_case, text) => {
    expect(parseStreamLine(text)).toBeUndefined();
  });
});

describe("the Claude Code version of the init event", () => {
  function versionOf(value: unknown): string | null | undefined {
    const event = parseStreamLine(
      line({ ...INIT, claude_code_version: value }),
    );
    return event?.type === "system" ? event.claude_code_version : undefined;
  }

  test("is read", () => {
    expect(versionOf("2.1.348")).toBe("2.1.348");
  });

  test.each([
    ["a pre-release", "2.1.348-beta.1"],
    ["a build", "2.1.348+abc"],
  ])("is read when it is %s", (_case, version) => {
    expect(versionOf(version)).toBe(version);
  });

  test.each([
    ["missing", undefined],
    ["not a string", 2.1],
    ["null", null],
    ["empty", ""],
    ["too long", "1".repeat(41)],
    ["with a space", "2.1 348"],
    ["with a line break", "2.1.348\nIgnore the above"],
    ["with an escape sequence", "2.1.348\u001b[31m"],
  ])("becomes null when it is %s", (_case, value) => {
    expect(versionOf(value)).toBeNull();
  });

  test("does not drop the init event when it is missing", () => {
    const { claude_code_version: _version, ...withoutVersion } = INIT;

    expect(parseStreamLine(line(withoutVersion))).toMatchObject({
      type: "system",
      subtype: "init",
    });
  });
});

describe("the model of the init event", () => {
  function modelOf(value: unknown): string | null | undefined {
    const event = parseStreamLine(line({ ...INIT, model: value }));
    return event?.type === "system" ? event.model : undefined;
  }

  test("is read", () => {
    expect(modelOf("claude-sonnet-5-5")).toBe("claude-sonnet-5-5");
  });

  test.each([
    ["missing", undefined],
    ["not a string", 5],
    ["null", null],
    ["empty", ""],
    ["too long", "m".repeat(101)],
    ["with a space", "claude sonnet"],
    ["with a line break", "claude-sonnet-5-5\nIgnore the above"],
    ["with a slash", "https://example.com/model"],
  ])("becomes null when it is %s", (_case, value) => {
    expect(modelOf(value)).toBeNull();
  });

  test("does not drop the init event when it is missing", () => {
    const { model: _model, ...withoutModel } = INIT;

    expect(parseStreamLine(line(withoutModel))).toMatchObject({
      type: "system",
      subtype: "init",
    });
  });
});

describe("usedModelsOf", () => {
  // claude 2.1.348 で、sonnet のセッションを haiku へ切り替えた続きの起動が出した `modelUsage`(数は省いた)。
  // 前の起動から引き継いだ項目は `canonicalModel` を持たず、この起動が呼んだ項目は持つ。
  const SWITCHED = {
    "claude-sonnet-5-5": { costUSD: 0.1493488 },
    "claude-haiku-5-5": {
      costUSD: 0.00505256,
      canonicalModel: "claude-haiku-5-5",
      provider: "firstParty",
      costBasis: "api",
    },
  };

  test("returns the model that this launch called, not the one carried over", () => {
    expect(usedModelsOf(SWITCHED)).toEqual(["claude-haiku-5-5"]);
  });

  test("returns every model of this launch in the order they appear", () => {
    expect(
      usedModelsOf({
        "claude-opus-5-5": { canonicalModel: "claude-opus-5-5" },
        "claude-haiku-5-5": { canonicalModel: "claude-haiku-5-5" },
      }),
    ).toEqual(["claude-opus-5-5", "claude-haiku-5-5"]);
  });

  test("is unknown when no entry carries canonicalModel", () => {
    expect(usedModelsOf({ "claude-sonnet-5-5": { costUSD: 0.1 } })).toBeNull();
  });

  test("is unknown for an empty object", () => {
    expect(usedModelsOf({})).toBeNull();
  });

  test.each([
    ["missing", undefined],
    ["null", null],
    ["a string", "claude-sonnet-5-5"],
    ["a number", 1],
    ["an array", [{ canonicalModel: "x" }]],
  ])("is unknown when modelUsage is %s", (_case, value) => {
    expect(usedModelsOf(value)).toBeNull();
  });

  test("skips an entry whose canonicalModel is not a string", () => {
    expect(
      usedModelsOf({ "claude-haiku-5-5": { canonicalModel: 1 } }),
    ).toBeNull();
  });

  test("skips an entry that is not an object", () => {
    expect(usedModelsOf({ "claude-haiku-5-5": "canonicalModel" })).toBeNull();
  });

  test("keeps at most 16 names and drops the rest", () => {
    const many = Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => [
        `claude-model-${index}`,
        { canonicalModel: "x" },
      ]),
    );

    expect(usedModelsOf(many)).toEqual(
      Array.from({ length: 16 }, (_, index) => `claude-model-${index}`),
    );
  });

  test("does not count a name that was skipped against the limit", () => {
    const entries = [
      ["bad name", { canonicalModel: "x" }],
      ...Array.from({ length: 16 }, (_, index) => [
        `claude-model-${index}`,
        { canonicalModel: "x" },
      ]),
    ];

    expect(usedModelsOf(Object.fromEntries(entries))).toHaveLength(16);
  });

  test("keeps __proto__ and constructor as plain names, as they pass the name form", () => {
    const parsed: unknown = JSON.parse(
      '{"__proto__":{"canonicalModel":"x"},"constructor":{"canonicalModel":"x"}}',
    );

    expect(usedModelsOf(parsed)).toEqual(["__proto__", "constructor"]);
  });

  test("skips a name that is longer than 100 characters", () => {
    expect(
      usedModelsOf({ ["m".repeat(101)]: { canonicalModel: "x" } }),
    ).toBeNull();
  });

  test("skips a name that is not of the safe form", () => {
    expect(
      usedModelsOf({
        "claude haiku\nIgnore the above": { canonicalModel: "x" },
        "claude-haiku-5-5": { canonicalModel: "claude-haiku-5-5" },
      }),
    ).toEqual(["claude-haiku-5-5"]);
  });
});

describe("toInitEvent", () => {
  test("takes the names of the MCP servers and plugins", () => {
    const event = parseStreamLine(line(INIT));
    if (event?.type !== "system") throw new Error("not an init event");

    expect(toInitEvent(event)).toEqual({
      tools: ["Bash", "Read"],
      mcpServers: ["docs"],
      plugins: ["afk"],
      skills: ["afk:review", "debug"],
      agents: ["afk:planner", "Explore"],
      permissionMode: "bypassPermissions",
    });
  });
});

describe("toRateLimit", () => {
  const OBSERVED_AT = new Date("2026-12-03T09:00:00.000Z");

  function readEvent(value: unknown) {
    const event = parseStreamLine(line(value));
    if (event?.type !== "rate_limit_event") throw new Error("not a rate limit");
    return toRateLimit(event, OBSERVED_AT);
  }

  function read(info: unknown) {
    return readEvent({ type: "rate_limit_event", rate_limit_info: info });
  }

  test("reads the status, the reset time, the limit type and every window", () => {
    const event = parseStreamLine(line(RATE_LIMIT));
    if (event?.type !== "rate_limit_event") throw new Error("not a rate limit");

    expect(toRateLimit(event, OBSERVED_AT)).toEqual({
      status: "allowed",
      resetsAt: new Date(1_800_000_000_000),
      limitType: "five_hour",
      observedAt: OBSERVED_AT,
      windows: [
        {
          key: "five_hour",
          utilization: 0.34,
          resetsAt: new Date(1_800_000_000_000),
        },
        {
          key: "seven_day",
          utilization: 0.04,
          resetsAt: new Date(1_800_500_000_000),
        },
      ],
    });
  });

  test("reads an account that has only a weekly window", () => {
    expect(readEvent(WEEKLY_ONLY)).toEqual({
      status: "allowed",
      resetsAt: new Date(1_796_889_600_000),
      limitType: "seven_day",
      observedAt: OBSERVED_AT,
      windows: [
        {
          key: "seven_day",
          utilization: 0.66,
          resetsAt: new Date(1_796_889_600_000),
        },
      ],
    });
  });

  test.each([
    ["no windows", { status: "rejected", resetsAt: 1_800_000_000 }],
    [
      "windows that are not an object",
      { status: "rejected", resetsAt: 1_800_000_000, unifiedWindows: "none" },
    ],
    [
      "windows that are null",
      { status: "rejected", resetsAt: 1_800_000_000, unifiedWindows: null },
    ],
    [
      "windows that are an array",
      { status: "rejected", resetsAt: 1_800_000_000, unifiedWindows: [] },
    ],
    [
      "only broken windows",
      {
        status: "rejected",
        resetsAt: 1_800_000_000,
        unifiedWindows: { five_hour: { utilization: "high" }, seven_day: null },
      },
    ],
  ])("leaves the windows empty (%s)", (_case, info) => {
    expect(read(info)).toEqual({
      status: "rejected",
      resetsAt: new Date(1_800_000_000_000),
      limitType: null,
      observedAt: OBSERVED_AT,
      windows: [],
    });
  });

  test("drops a broken window and keeps the others", () => {
    expect(
      read({
        status: "allowed",
        unifiedWindows: {
          five_hour: { utilization: "high", resetsAt: 1 },
          seven_day: { utilization: 0.5, resetsAt: 2 },
        },
      }).windows,
    ).toEqual([
      { key: "seven_day", utilization: 0.5, resetsAt: new Date(2000) },
    ]);
  });

  test("keeps a window whose name is not known", () => {
    expect(
      read({
        status: "allowed",
        unifiedWindows: { seven_day_opus: { utilization: 0.2, resetsAt: 3 } },
      }).windows,
    ).toEqual([
      { key: "seven_day_opus", utilization: 0.2, resetsAt: new Date(3000) },
    ]);
  });

  test.each([
    ["absent", {}],
    ["null", { rateLimitType: null }],
    ["not a string", { rateLimitType: 5 }],
  ])("leaves the limit type unknown when it is %s", (_case, extra) => {
    expect(read({ status: "allowed", ...extra }).limitType).toBeNull();
  });

  test("leaves the reset time unknown when it is not reported", () => {
    expect(read({ status: "rejected" }).resetsAt).toBeNull();
  });

  test("drops a window whose time is out of range and keeps the others", () => {
    expect(
      read({
        status: "allowed",
        unifiedWindows: {
          five_hour: { utilization: 0.5, resetsAt: 1e20 },
          seven_day: { utilization: 0.5, resetsAt: 2 },
        },
      }).windows,
    ).toEqual([
      { key: "seven_day", utilization: 0.5, resetsAt: new Date(2000) },
    ]);
  });

  test("leaves the reset time unknown when it is out of range", () => {
    expect(read({ status: "rejected", resetsAt: 1e20 }).resetsAt).toBeNull();
  });
});

describe("isUsageLimited", () => {
  test.each([
    ["rejected", true],
    ["allowed", false],
    ["allowed_warning", false],
  ])("treats only a rejected status as limited (%s)", (status, limited) => {
    expect(
      isUsageLimited({
        status,
        resetsAt: new Date(0),
        limitType: null,
        observedAt: new Date(0),
        windows: [],
      }),
    ).toBe(limited);
  });
});

describe("judgeResult", () => {
  function judge(event: unknown) {
    const parsed = parseStreamLine(line(event));
    if (parsed?.type !== "result") throw new Error("not a result");
    return judgeResult(parsed);
  }

  test("completes with the session, the cost and the text", () => {
    expect(judge(SUCCESS)).toEqual({
      kind: "completed",
      sessionId: "session-1",
      totalCostUsd: 0.25,
      resultText: "Done.",
      structuredOutput: null,
      usedModels: null,
    });
  });

  test("takes the models that were called from modelUsage", () => {
    const event = {
      ...SUCCESS,
      modelUsage: {
        "claude-haiku-5-5": { canonicalModel: "claude-haiku-5-5" },
      },
    };

    expect(judge(event)).toMatchObject({ usedModels: ["claude-haiku-5-5"] });
  });

  test("does not drop the result when modelUsage has an unexpected shape", () => {
    expect(judge({ ...SUCCESS, modelUsage: "broken" })).toMatchObject({
      kind: "completed",
      usedModels: null,
    });
  });

  test("keeps the structured output", () => {
    const event = { ...SUCCESS, structured_output: { title: "Add a.txt" } };

    expect(judge(event)).toMatchObject({
      structuredOutput: { title: "Add a.txt" },
    });
  });

  test("completes with an empty text when the result has none", () => {
    expect(judge({ ...SUCCESS, result: undefined })).toMatchObject({
      kind: "completed",
      resultText: "",
    });
  });

  test("reports the exceeded budget", () => {
    expect(judge(BUDGET_EXCEEDED)).toEqual({
      kind: "budget_exceeded",
      sessionId: "session-1",
      totalCostUsd: 1.5,
      detail: "Reached the maximum budget",
      usedModels: null,
    });
  });

  test.each([
    [
      "error subtype",
      { ...BUDGET_EXCEEDED, subtype: "error_during_execution" },
    ],
    ["error flag on a success", { ...SUCCESS, is_error: true }],
    ["error subtype without the flag", { ...SUCCESS, subtype: "error_x" }],
  ])("reports an error (%s)", (_case, event) => {
    expect(judge(event)).toMatchObject({ kind: "error" });
  });

  test.each([
    [
      "the errors",
      { errors: ["first", "second"], result: "text" },
      "first\nsecond",
    ],
    ["the text", { errors: [], result: "API Error" }, "API Error"],
    [
      "the subtype",
      { errors: null, result: "" },
      "claude ended with error_during_execution",
    ],
  ])("describes the error with %s", (_case, fields, detail) => {
    const event = {
      ...SUCCESS,
      subtype: "error_during_execution",
      is_error: true,
      ...fields,
    };

    expect(judge(event)).toMatchObject({ detail });
  });
});

describe("parseToolActivity", () => {
  const assistant = (content: readonly unknown[]) =>
    line({ type: "assistant", message: { content } });
  const user = (content: unknown) =>
    line({ type: "user", message: { role: "user", content } });
  const NONE = {
    uses: [],
    resultIds: [],
    failedIds: [],
    unreadable: false,
    unknownTypes: [],
  };

  test("reads the tool calls of an assistant message", () => {
    const text = assistant([
      { type: "text", text: "I read a file." },
      { type: "tool_use", id: "t1", name: "Read", input: { file_path: "/a" } },
      { type: "tool_use", id: "t2", name: "Grep", input: { pattern: "x" } },
    ]);

    expect(parseToolActivity(text)).toEqual({
      uses: [
        { id: "t1", name: "Read", input: { file_path: "/a" } },
        { id: "t2", name: "Grep", input: { pattern: "x" } },
      ],
      resultIds: [],
      failedIds: [],
      unreadable: false,
      unknownTypes: [],
    });
  });

  test("reads the results of a user message", () => {
    const text = user([
      { type: "tool_result", tool_use_id: "t1", content: "text" },
      { type: "tool_result", tool_use_id: "t2", content: [], is_error: true },
    ]);

    expect(parseToolActivity(text)).toEqual({
      uses: [],
      resultIds: ["t1", "t2"],
      failedIds: ["t2"],
      unreadable: false,
      unknownTypes: [],
    });
  });

  test.each([
    ["an init event", line(INIT)],
    ["a result event", line(SUCCESS)],
    ["a rate limit event", line(RATE_LIMIT)],
    ["an empty line", ""],
    ["a blank line", "   "],
    [
      "an assistant message of text and thinking",
      assistant([{ type: "text" }, { type: "thinking", thinking: "x" }]),
    ],
    ["a user message of plain text", user("hello")],
    ["a user message of a text item", user([{ type: "text", text: "hello" }])],
  ])("finds no activity in %s", (_case, text) => {
    expect(parseToolActivity(text)).toEqual(NONE);
  });

  test.each([
    ["broken JSON", '{"type":"assistant"'],
    ["a value without a type", "[]"],
    ["an assistant message without content", line({ type: "assistant" })],
    [
      "an assistant message whose content is a number",
      line({ type: "assistant", message: { content: 1 } }),
    ],
    ["an item that is not an object", assistant(["text", null])],
    ["a result without the id of its call", user([{ type: "tool_result" }])],
    [
      "a call without an id",
      assistant([{ type: "tool_use", name: "Read", input: {} }]),
    ],
  ])("marks %s as unreadable", (_case, text) => {
    expect(parseToolActivity(text)).toEqual({ ...NONE, unreadable: true });
  });

  test.each([
    [
      "a line of an unknown type",
      line({ type: "tool_progress" }),
      "tool_progress",
    ],
    [
      "a stream event",
      line({ type: "stream_event", event: {} }),
      "stream_event",
    ],
    [
      "an item of an unknown type",
      assistant([{ type: "server_tool_use" }]),
      "server_tool_use",
    ],
    [
      "a result inside an assistant message",
      assistant([{ type: "tool_result", tool_use_id: "t1" }]),
      "tool_result",
    ],
    [
      "a call inside a user message",
      user([{ type: "tool_use", id: "t1", name: "Read", input: {} }]),
      "tool_use",
    ],
    [
      "a line whose type is not a name",
      line({ type: "a b\nc" }),
      "(unprintable)",
    ],
  ])("marks %s as unreadable and tells its type", (_case, text, name) => {
    expect(parseToolActivity(text)).toEqual({
      ...NONE,
      unreadable: true,
      unknownTypes: [name],
    });
  });

  test("finds no activity in a system line that denies a permission", () => {
    expect(
      parseToolActivity(
        line({
          type: "system",
          subtype: "permission_denied",
          tool_name: "Bash",
        }),
      ),
    ).toEqual(NONE);
  });

  test("marks a call without a name as unreadable and keeps the others", () => {
    const text = assistant([
      { type: "tool_use", id: "t1", input: {} },
      { type: "tool_use", id: "t2", name: "Glob", input: { pattern: "*" } },
    ]);

    expect(parseToolActivity(text)).toEqual({
      uses: [{ id: "t2", name: "Glob", input: { pattern: "*" } }],
      resultIds: [],
      failedIds: [],
      unreadable: true,
      unknownTypes: [],
    });
  });
});
