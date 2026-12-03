import { describe, expect, test } from "bun:test";

import {
  isUsageLimited,
  judgeResult,
  parseStreamLine,
  toInitEvent,
  toRateLimit,
} from "@/server/infrastructure/agent/stream-json";

// 実物(claude 2.1.335)と同じ項目名を持つ、最小の行。知らない項目も混ぜ、読み飛ばすことを確かめる。
const INIT = {
  type: "system",
  subtype: "init",
  session_id: "session-1",
  cwd: "/work",
  model: "sonnet",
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
  test("reads the status, the reset time and the five hour window", () => {
    const event = parseStreamLine(line(RATE_LIMIT));
    if (event?.type !== "rate_limit_event") throw new Error("not a rate limit");

    expect(toRateLimit(event)).toEqual({
      status: "allowed",
      resetsAt: new Date(1_800_000_000_000),
      fiveHourUtilization: 0.34,
      fiveHourResetsAt: new Date(1_800_000_000_000),
    });
  });

  test.each([
    ["no windows", { status: "rejected", resetsAt: 1_800_000_000 }],
    [
      "no five hour window",
      {
        status: "rejected",
        resetsAt: 1_800_000_000,
        unifiedWindows: { seven_day: { utilization: 1, resetsAt: 1 } },
      },
    ],
    [
      "a broken five hour window",
      {
        status: "rejected",
        resetsAt: 1_800_000_000,
        unifiedWindows: { five_hour: { utilization: "high" } },
      },
    ],
  ])("leaves the five hour window unknown (%s)", (_case, info) => {
    const event = parseStreamLine(
      line({ type: "rate_limit_event", rate_limit_info: info }),
    );
    if (event?.type !== "rate_limit_event") throw new Error("not a rate limit");

    expect(toRateLimit(event)).toEqual({
      status: "rejected",
      resetsAt: new Date(1_800_000_000_000),
      fiveHourUtilization: null,
      fiveHourResetsAt: null,
    });
  });

  test("leaves the reset time unknown when it is not reported", () => {
    const event = parseStreamLine(
      line({
        type: "rate_limit_event",
        rate_limit_info: { status: "rejected" },
      }),
    );
    if (event?.type !== "rate_limit_event") throw new Error("not a rate limit");

    expect(toRateLimit(event).resetsAt).toBeNull();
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
        fiveHourUtilization: null,
        fiveHourResetsAt: null,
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
