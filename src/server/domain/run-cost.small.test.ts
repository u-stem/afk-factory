import { describe, expect, test } from "bun:test";

import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import { CALL_TOTALS_MAX, callTotalsOf } from "@/server/domain/run-cost";

function request(overrides: Partial<AgentApiCall> = {}): AgentApiCall {
  return {
    kind: "request",
    sequence: 0,
    occurredAt: 0,
    model: "claude-opus-5-6",
    querySource: "sdk",
    effort: "high",
    agentId: null,
    costUsdMicros: 100,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    contextWindowSize: null,
    durationMs: null,
    statusCode: null,
    errorType: null,
    ...overrides,
  };
}

const FAILURE = { kind: "error", costUsdMicros: null } as const;

describe("callTotalsOf", () => {
  test("is empty for a launch without records", () => {
    expect(callTotalsOf([])).toEqual([]);
  });

  test("adds up the calls of the same model and effort", () => {
    expect(callTotalsOf([request(), request(), request(FAILURE)])).toEqual([
      {
        model: "claude-opus-5-6",
        effort: "high",
        requests: 2,
        failures: 1,
        costMicros: 200,
      },
    ]);
  });

  test("keeps the efforts of one model apart, the most expensive first", () => {
    expect(
      callTotalsOf([
        request({ effort: "low", costUsdMicros: 1 }),
        request({ effort: null, costUsdMicros: null }),
        request({ effort: "high", costUsdMicros: 2 }),
        request({ effort: "medium", costUsdMicros: 0 }),
      ]).map(({ effort, costMicros }) => [effort, costMicros]),
    ).toEqual([
      ["high", 2],
      ["low", 1],
      ["medium", 0],
      [null, null],
    ]);
  });

  test("does not count the cost that a failure claims", () => {
    expect(
      callTotalsOf([request({ kind: "error", costUsdMicros: 5 })])[0]
        ?.costMicros,
    ).toBeNull();
  });

  test("leaves the cost unknown when the sum is not a safe integer", () => {
    const costUsdMicros = Number.MAX_SAFE_INTEGER;

    expect(
      callTotalsOf([request({ costUsdMicros }), request({ costUsdMicros })])[0]
        ?.costMicros,
    ).toBeNull();
  });

  describe("of a launch with as many pairs as fit", () => {
    test("keeps every pair", () => {
      const calls = Array.from({ length: CALL_TOTALS_MAX }, (_, index) =>
        request({ model: `model-${index}` }),
      );

      expect(callTotalsOf(calls).map(({ model }) => model)).toEqual(
        calls.map(({ model }) => model),
      );
    });
  });

  describe("of a launch with too many pairs", () => {
    // 名前のない組が1つと、費用が 1 から 20 までの組。
    const calls = [
      request({ model: null, effort: null, costUsdMicros: 1000 }),
      ...Array.from({ length: 20 }, (_, index) =>
        request({ model: `model-${index + 1}`, costUsdMicros: index + 1 }),
      ),
      request({ ...FAILURE, model: "model-1" }),
    ];

    test("keeps the most expensive pairs and puts the rest into one without names", () => {
      const totals = callTotalsOf(calls);

      expect([totals.length, totals[0], totals.at(-1)?.model]).toEqual([
        CALL_TOTALS_MAX,
        {
          model: null,
          effort: null,
          requests: 6,
          failures: 1,
          costMicros: 1015,
        },
        "model-6",
      ]);
    });

    test.each([
      ["the effort", { model: "model-old", effort: null }],
      ["the model", { model: null, effort: "high" }],
    ])("keeps an expensive pair that lacks only %s", (_case, names) => {
      const totals = callTotalsOf([
        ...calls,
        request({ ...names, costUsdMicros: 5000 }),
      ]);

      expect(totals[0]).toEqual({
        ...names,
        requests: 1,
        failures: 0,
        costMicros: 5000,
      });
    });

    test("keeps the sum of the cost", () => {
      expect(
        callTotalsOf(calls).reduce(
          (sum, { costMicros }) => sum + (costMicros ?? 0),
          0,
        ),
      ).toBe(1210);
    });
  });
});
