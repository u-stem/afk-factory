import { describe, expect, test } from "bun:test";

import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import { summarizeLaunchCalls } from "@/server/domain/launch-calls";

function request(overrides: Partial<AgentApiCall> = {}): AgentApiCall {
  return {
    kind: "request",
    sequence: 0,
    occurredAt: 0,
    model: "claude-opus-4-8",
    querySource: "sdk",
    effort: null,
    agentId: null,
    costUsdMicros: 1000,
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 100,
    cacheCreationTokens: 1000,
    contextWindowSize: 200_000,
    durationMs: 1000,
    statusCode: null,
    errorType: null,
    ...overrides,
  };
}

function failure(overrides: Partial<AgentApiCall> = {}): AgentApiCall {
  return request({
    kind: "error",
    costUsdMicros: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    contextWindowSize: null,
    statusCode: 429,
    errorType: "rate_limit_error",
    ...overrides,
  });
}

describe("summarizeLaunchCalls", () => {
  test("is null when the launch has no stored call", () => {
    expect(summarizeLaunchCalls([])).toBeNull();
  });

  test("counts the requests", () => {
    expect(
      summarizeLaunchCalls([request(), request(), failure()])?.requests,
    ).toBe(2);
  });

  describe("the models", () => {
    test("puts the pair of a model and an effort that cost the most first", () => {
      expect(
        summarizeLaunchCalls([
          request({ model: "claude-haiku-5-5", costUsdMicros: 20 }),
          request({
            model: "claude-opus-5-6",
            effort: "high",
            costUsdMicros: 500,
          }),
        ])?.models,
      ).toEqual([
        { model: "claude-opus-5-6", effort: "high" },
        { model: "claude-haiku-5-5", effort: null },
      ]);
    });

    test("leaves out the calls that did not name a model", () => {
      expect(
        summarizeLaunchCalls([request({ model: null, effort: "high" })])
          ?.models,
      ).toEqual([]);
    });
  });

  describe("the cost", () => {
    test("adds up the requests, the sub-agents included", () => {
      expect(
        summarizeLaunchCalls([
          request({ costUsdMicros: 1500 }),
          request({ costUsdMicros: 2500, agentId: "agent-1" }),
        ])?.costUsdMicros,
      ).toBe(4000);
    });

    test("skips a request that carried no cost", () => {
      expect(
        summarizeLaunchCalls([
          request({ costUsdMicros: 1500 }),
          request({ costUsdMicros: null }),
        ])?.costUsdMicros,
      ).toBe(1500);
    });

    test("is null when no request carried a cost", () => {
      expect(
        summarizeLaunchCalls([request({ costUsdMicros: null })])?.costUsdMicros,
      ).toBeNull();
    });

    test("does not count the cost of a failure", () => {
      expect(
        summarizeLaunchCalls([failure({ costUsdMicros: 999 })])?.costUsdMicros,
      ).toBeNull();
    });

    test("is null when the sum is not a safe integer", () => {
      expect(
        summarizeLaunchCalls([
          request({ costUsdMicros: Number.MAX_SAFE_INTEGER }),
          request({ costUsdMicros: Number.MAX_SAFE_INTEGER }),
        ])?.costUsdMicros,
      ).toBeNull();
    });
  });

  describe("the failures", () => {
    test("groups them by the type and the status code", () => {
      expect(
        summarizeLaunchCalls([
          failure(),
          failure(),
          failure({ statusCode: 529, errorType: "overloaded_error" }),
        ])?.failures,
      ).toEqual([
        { errorType: "rate_limit_error", statusCode: 429, count: 2 },
        { errorType: "overloaded_error", statusCode: 529, count: 1 },
      ]);
    });

    test("keeps the same type with another status code apart", () => {
      expect(
        summarizeLaunchCalls([failure(), failure({ statusCode: 500 })])
          ?.failures,
      ).toHaveLength(2);
    });

    test("orders by the count, then by the name", () => {
      expect(
        summarizeLaunchCalls([
          failure({ errorType: "timeout", statusCode: null }),
          failure({ errorType: "api_error", statusCode: 500 }),
          failure({ errorType: "other", statusCode: null }),
          failure({ errorType: "other", statusCode: null }),
        ])?.failures.map((group) => group.errorType),
      ).toEqual(["other", "api_error", "timeout"]);
    });

    test("orders the names the same way whatever order they were given", () => {
      const names = (types: readonly ("api_error" | "timeout")[]) =>
        summarizeLaunchCalls(
          types.map((errorType) => failure({ errorType, statusCode: null })),
        )?.failures.map((group) => group.errorType);

      expect([
        names(["api_error", "timeout"]),
        names(["timeout", "api_error"]),
      ]).toEqual([
        ["api_error", "timeout"],
        ["api_error", "timeout"],
      ]);
    });

    test("orders the same name by the status code", () => {
      expect(
        summarizeLaunchCalls([
          failure({ statusCode: 500 }),
          failure({ statusCode: null }),
          failure({ statusCode: 429 }),
        ])?.failures.map((group) => group.statusCode),
      ).toEqual([429, 500, null]);
    });

    test("puts a failure of no type after the named ones with the same count", () => {
      expect(
        summarizeLaunchCalls([
          failure({ errorType: null, statusCode: null }),
          failure({ errorType: "timeout", statusCode: null }),
        ])?.failures.map((group) => group.errorType),
      ).toEqual(["timeout", null]);
    });

    test("puts a named failure before one of no type, whatever the order given", () => {
      expect(
        summarizeLaunchCalls([
          failure({ errorType: "timeout", statusCode: null }),
          failure({ errorType: null, statusCode: null }),
          failure({ errorType: "api_error", statusCode: 500 }),
          failure({ errorType: null, statusCode: 500 }),
        ])?.failures.map((group) => group.errorType),
      ).toEqual(["api_error", "timeout", null, null]);
    });

    test("puts a status code before none, whatever the order given", () => {
      expect(
        summarizeLaunchCalls([
          failure({ errorType: "timeout", statusCode: 504 }),
          failure({ errorType: "timeout", statusCode: null }),
          failure({ errorType: "timeout", statusCode: 500 }),
        ])?.failures.map((group) => group.statusCode),
      ).toEqual([500, 504, null]);
    });

    test("is empty when no call failed", () => {
      expect(summarizeLaunchCalls([request()])?.failures).toEqual([]);
    });
  });

  describe("the peak of the context", () => {
    test("adds the input, the cache reads and the cache writes of a request", () => {
      expect(summarizeLaunchCalls([request()])?.peakContextTokens).toBe(1110);
    });

    test("takes the largest request of the main session", () => {
      expect(
        summarizeLaunchCalls([
          request({
            inputTokens: 5,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
          }),
          request({
            inputTokens: 9000,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
          }),
          request({
            inputTokens: 700,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
          }),
        ])?.peakContextTokens,
      ).toBe(9000);
    });

    test("takes the largest ratio of the window, not the largest count of tokens", () => {
      expect(
        summarizeLaunchCalls([
          request({
            inputTokens: 170_000,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            contextWindowSize: 200_000,
          }),
          request({
            inputTokens: 300_000,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            contextWindowSize: 1_000_000,
          }),
        ]),
      ).toMatchObject({
        peakContextTokens: 170_000,
        contextWindowSize: 200_000,
      });
    });

    test("breaks a tie of the ratio by the larger count of tokens", () => {
      expect(
        summarizeLaunchCalls([
          request({
            inputTokens: 100_000,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            contextWindowSize: 200_000,
          }),
          request({
            inputTokens: 500_000,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            contextWindowSize: 1_000_000,
          }),
        ])?.peakContextTokens,
      ).toBe(500_000);
    });

    test("keeps the first of two requests that tie in both", () => {
      expect(
        summarizeLaunchCalls([
          request({ agentId: null, model: "first" }),
          request({ agentId: null, model: "second" }),
        ])?.peakContextTokens,
      ).toBe(1110);
    });

    test("takes the window of the request that made the peak", () => {
      expect(
        summarizeLaunchCalls([
          request({ inputTokens: 5, contextWindowSize: 200_000 }),
          request({ inputTokens: 9000, contextWindowSize: 1_000_000 }),
        ])?.contextWindowSize,
      ).toBe(1_000_000);
    });

    test("does not count a sub-agent", () => {
      expect(
        summarizeLaunchCalls([
          request({ inputTokens: 5 }),
          request({ inputTokens: 900_000, agentId: "agent-1" }),
        ])?.peakContextTokens,
      ).toBe(1105);
    });

    test("counts the tokens that are known when some are not", () => {
      expect(
        summarizeLaunchCalls([
          request({
            inputTokens: 40,
            cacheReadTokens: null,
            cacheCreationTokens: null,
          }),
        ])?.peakContextTokens,
      ).toBe(40);
    });

    test("skips a request that knows no tokens", () => {
      expect(
        summarizeLaunchCalls([
          request({
            inputTokens: null,
            cacheReadTokens: null,
            cacheCreationTokens: null,
          }),
        ])?.peakContextTokens,
      ).toBeNull();
    });

    test("skips a request that knows no window", () => {
      expect(
        summarizeLaunchCalls([request({ contextWindowSize: null })])
          ?.contextWindowSize,
      ).toBeNull();
    });

    test("skips a request whose tokens do not add up to a safe integer", () => {
      expect(
        summarizeLaunchCalls([
          request({
            inputTokens: Number.MAX_SAFE_INTEGER,
            cacheReadTokens: Number.MAX_SAFE_INTEGER,
          }),
        ])?.peakContextTokens,
      ).toBeNull();
    });

    test("skips a window of zero", () => {
      expect(
        summarizeLaunchCalls([request({ contextWindowSize: 0 })])
          ?.peakContextTokens,
      ).toBeNull();
    });

    test("is null when the launch has only failures", () => {
      expect(summarizeLaunchCalls([failure()])?.peakContextTokens).toBeNull();
    });
  });
});
