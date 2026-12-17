import { describe, expect, test } from "bun:test";

import { claudeArgs } from "@/server/infrastructure/agent/claude-runner";
import {
  judgeResult,
  parseStreamLine,
  parseToolActivity,
  toRateLimit,
} from "@/server/infrastructure/agent/stream-json";

import { agentRequest } from "./agent-request-fixtures";
import {
  FAKE_CLAUDE_VERSION,
  FAKE_DEFAULT_MODEL,
  initEvent,
  modelUsageOf,
  parseClaudeArgs,
  rateLimitEvent,
  resultEvent,
  reviewReadEvents,
} from "./fake-claude";
import { structuredOutputLines, workLines } from "./work-log-fixtures";

// 偽の claude が出す行を、サーバーの読み手(`stream-json.ts`)に通す。
// 形がずれると、読み手は行を捨てるか、項目を null にするので、ui-check を流さなくても、ここで落ちる。

const NOW = new Date("2026-12-12T01:00:00.000Z");
const WRITTEN_AT = NOW.toISOString();

function printCall(overrides: Parameters<typeof agentRequest>[0] = {}) {
  const call = parseClaudeArgs(
    claudeArgs("claude", agentRequest(overrides)).slice(1),
  );
  if (call.kind !== "print") throw new Error("Expected a print call");
  return call;
}

const FOUND = {
  mcpServers: ["afk-github"],
  plugin: { name: "afk", path: "/ext/plugin" },
  skills: ["afk:review"],
  agents: ["afk:planner"],
};

// 本物の起動を、偽の claude が読んで返す `system/init`。`main` と同じく、書いた時刻を足す。
function initLine(overrides: Parameters<typeof agentRequest>[0] = {}): string {
  return JSON.stringify({
    ...initEvent("s1", printCall(overrides), FOUND),
    written_at: WRITTEN_AT,
  });
}

const MODEL_USAGE = modelUsageOf(
  { "claude-opus-5": 0.3, [FAKE_DEFAULT_MODEL]: 0.12 },
  FAKE_DEFAULT_MODEL,
);

function resultLine(structuredOutput: unknown): string {
  return JSON.stringify({
    ...resultEvent({
      sessionId: "s1",
      totalCostUsd: 0.42,
      text: "Done.",
      structuredOutput,
      modelUsage: MODEL_USAGE,
    }),
    written_at: WRITTEN_AT,
  });
}

describe("the system/init line of the fake claude, read by the real reader", () => {
  test.each([
    ["a work launch", {}],
    ["a launch that asks for a shape", { jsonSchema: "{}" }],
    [
      "a launch without tools",
      { expected: { ...agentRequest().expected, tools: [] } },
    ],
  ] as const)("reads the line of %s as an init event", (_case, overrides) => {
    expect(parseStreamLine(initLine(overrides))).toMatchObject({
      type: "system",
      subtype: "init",
      session_id: "s1",
    });
  });

  test("reads the version that it names, not as unknown", () => {
    expect(parseStreamLine(initLine())).toMatchObject({
      claude_code_version: FAKE_CLAUDE_VERSION,
    });
  });

  test("reads the model that it names, not as unknown", () => {
    expect(parseStreamLine(initLine())).toMatchObject({
      model: FAKE_DEFAULT_MODEL,
    });
  });

  test("reads the tools that the real runner asked for", () => {
    expect(parseStreamLine(initLine())).toMatchObject({
      tools: agentRequest().expected.tools,
    });
  });
});

describe("the rate_limit_event line of the fake claude, read by the real reader", () => {
  const line = JSON.stringify(rateLimitEvent(NOW.getTime()));

  test("reads the line as a rate limit event", () => {
    expect(parseStreamLine(line)).toMatchObject({ type: "rate_limit_event" });
  });

  test("reads the state as one that allows more work", () => {
    const event = parseStreamLine(line);

    expect(
      event?.type === "rate_limit_event" && toRateLimit(event),
    ).toMatchObject({ status: "allowed", limitType: "five_hour" });
  });

  test("reads both windows of the usage", () => {
    const event = parseStreamLine(line);

    expect(
      event?.type === "rate_limit_event" &&
        toRateLimit(event).windows.map((window) => window.key),
    ).toEqual(["five_hour", "seven_day"]);
  });
});

describe("the result line of the fake claude, read by the real reader", () => {
  function judged(structuredOutput: unknown) {
    const event = parseStreamLine(resultLine(structuredOutput));
    return event?.type === "result" ? judgeResult(event) : undefined;
  }

  test("reads the line of a launch without a shape as a completed one", () => {
    expect(judged(null)).toMatchObject({
      kind: "completed",
      sessionId: "s1",
      totalCostUsd: 0.42,
      resultText: "Done.",
    });
  });

  test("reads the structured output that it carries", () => {
    expect(judged({ title: "t", body: "b" })).toMatchObject({
      kind: "completed",
      structuredOutput: { title: "t", body: "b" },
    });
  });

  test("reads the model that this launch called, from the usage", () => {
    expect(judged(null)).toMatchObject({ usedModels: [FAKE_DEFAULT_MODEL] });
  });
});

// 作業ログと読んだ場所の確かめのための行。ファクトリーの起動の読み手は読まず、作業ログの読み手が読む。
// 読み手は、形が読めない行を `unreadable` にして、確かめられなかったものとして扱うので、そうならないことを確かめる。
const OTHER_LINES: readonly (readonly [string, readonly unknown[]])[] = [
  ["the tool calls of a review", reviewReadEvents("/work")],
  [
    "the tool calls of a review that reads outside",
    reviewReadEvents("/work", true),
  ],
  ...(["implement", "fix", "revision"] as const).map(
    (flavor) =>
      [
        `the work of a ${flavor} launch`,
        workLines({
          title: "題",
          flavor,
          pending: false,
          question: "どうしますか?",
          now: NOW,
        }),
      ] as const,
  ),
  [
    "the work of a launch that waits",
    workLines({
      title: "題",
      flavor: "implement",
      pending: true,
      question: null,
      now: NOW,
    }),
  ],
  [
    "the call of the tool that answers with a shape",
    structuredOutputLines({ output: { title: "t" }, now: NOW }),
  ],
];

describe("the other lines of the fake claude, read by the real reader", () => {
  test.each(OTHER_LINES)(
    "leaves %s out of the events that the factory reads",
    (_case, lines) => {
      expect(
        lines.map((line) => parseStreamLine(JSON.stringify(line))),
      ).toEqual(lines.map(() => undefined));
    },
  );

  test.each(OTHER_LINES)(
    "has no line among %s that the reader of the tool calls cannot read",
    (_case, lines) => {
      expect(
        lines.filter((line) => {
          const activity = parseToolActivity(JSON.stringify(line));
          return activity.unreadable || activity.unknownTypes.length > 0;
        }),
      ).toEqual([]);
    },
  );

  test("reads each call of a review as a call that its result answers", () => {
    const activities = reviewReadEvents("/work").map((line) =>
      parseToolActivity(JSON.stringify(line)),
    );
    const used = activities.flatMap((activity) =>
      activity.uses.map((use) => use.id),
    );
    const answered = activities.flatMap((activity) => activity.resultIds);

    expect(answered).toEqual(used);
  });
});
