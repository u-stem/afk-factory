import { describe, expect, test } from "bun:test";

import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import {
  CALL_TOTALS_MAX,
  type CallTotal,
  callTotalsOf,
  costBreakdownOf,
} from "@/server/domain/run-cost";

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

describe("costBreakdownOf", () => {
  const OPUS = "claude-opus-5-6";
  const HAIKU = "claude-haiku-5-5";
  const ENDED = { costUsd: 0, running: false };
  const RUNNING = { costUsd: 0, running: true };

  type Launches = Parameters<typeof costBreakdownOf>[0];
  type Label = Launches[number]["label"];

  function total(
    model: string | null,
    effort: string | null,
    costUsd: number | null,
  ): CallTotal {
    return {
      model,
      effort,
      requests: costUsd === null ? 0 : 1,
      failures: costUsd === null ? 1 : 0,
      costMicros: costUsd === null ? null : costUsd * 1_000_000,
    };
  }

  function launch(label: Label, callTotals: readonly CallTotal[] | null) {
    return { label, callTotals };
  }

  test.each<[string, Launches]>([
    ["has no launches", []],
    ["has only launches without totals", [launch("implementing", null)]],
  ])("is null when the run %s", (_case, launches) => {
    expect(costBreakdownOf(launches, ENDED)).toBeNull();
  });

  test("adds up every launch of a step, in the order the steps first started", () => {
    const launches = [
      launch("implementing", [total(OPUS, "high", 1)]),
      launch("fixing", [total(OPUS, "high", 0.5)]),
      launch("implementing", [total(OPUS, "high", 2)]),
    ];

    expect(costBreakdownOf(launches, ENDED)?.steps).toEqual([
      {
        label: "implementing",
        costUsd: 3,
        parts: [{ model: OPUS, effort: "high", costUsd: 3 }],
      },
      {
        label: "fixing",
        costUsd: 0.5,
        parts: [{ model: OPUS, effort: "high", costUsd: 0.5 }],
      },
    ]);
  });

  test("keeps the models and the efforts of a mixed step apart, the most expensive first", () => {
    const launches = [
      launch("implementing", [
        total(HAIKU, null, 0.25),
        total(OPUS, "low", 0.5),
      ]),
      launch("implementing", [total(OPUS, "high", 2)]),
    ];

    expect(costBreakdownOf(launches, ENDED)?.steps).toEqual([
      {
        label: "implementing",
        costUsd: 2.75,
        parts: [
          { model: OPUS, effort: "high", costUsd: 2 },
          { model: OPUS, effort: "low", costUsd: 0.5 },
          { model: HAIKU, effort: null, costUsd: 0.25 },
        ],
      },
    ]);
  });

  describe("for a pair without a cost and an effort", () => {
    function partsOf(...launches: Launches) {
      return costBreakdownOf(launches, ENDED)?.steps[0]?.parts;
    }

    test("leaves it out when another launch of the step knows the effort of the model", () => {
      expect(
        partsOf(
          launch("implementing", [total(OPUS, null, null)]),
          launch("implementing", [total(OPUS, "high", 1)]),
        ),
      ).toEqual([{ model: OPUS, effort: "high", costUsd: 1 }]);
    });

    test("keeps it when only another model has an effort", () => {
      expect(
        partsOf(
          launch("implementing", [
            total(OPUS, "high", 1),
            total(HAIKU, null, null),
          ]),
        ),
      ).toEqual([
        { model: OPUS, effort: "high", costUsd: 1 },
        { model: HAIKU, effort: null, costUsd: null },
      ]);
    });
  });

  test("puts the pairs of a step beyond the limit into one without names", () => {
    const pairs = Array.from({ length: CALL_TOTALS_MAX }, (_, index) =>
      total(`model-${index}`, "high", 1),
    );
    const step = costBreakdownOf(
      [
        launch("implementing", pairs),
        launch("implementing", [total("model-other", "high", 1)]),
      ],
      ENDED,
    )?.steps[0];

    expect([step?.costUsd, step?.parts.length, step?.parts[0]]).toEqual([
      17,
      CALL_TOTALS_MAX,
      { model: null, effort: null, costUsd: 2 },
    ]);
  });

  describe("for a launch without a cost", () => {
    const recorded = launch("implementing", [total(OPUS, "high", 1)]);

    test.each<[string, readonly CallTotal[] | null]>([
      ["whose records never came", []],
      ["whose totals were not written", null],
    ])(
      "keeps the step %s without a cost once the run ended",
      (_case, totals) => {
        expect(
          costBreakdownOf([recorded, launch("claim_checking", totals)], ENDED)
            ?.steps[1],
        ).toEqual({ label: "claim_checking", costUsd: null, parts: [] });
      },
    );

    test("leaves out the step that has not ended while the run goes on", () => {
      expect(
        costBreakdownOf([recorded, launch("fixing", null)], RUNNING)?.steps.map(
          ({ label }) => label,
        ),
      ).toEqual(["implementing"]);
    });

    test("keeps the ended launches of a step that runs again", () => {
      expect(
        costBreakdownOf([recorded, launch("implementing", null)], RUNNING)
          ?.steps[0]?.costUsd,
      ).toBe(1);
    });
  });

  describe("compared with the cost of the run", () => {
    const launches = [launch("implementing", [total(OPUS, "high", 1)])];

    test.each<[string, number, number | null]>([
      ["is $0.20 short", 1.2, 0.2],
      ["is $0.01 short", 1.01, 0.01],
      ["is short by less than a cent", 1.009, null],
      ["is the same", 1, null],
      ["is more", 0.5, null],
    ])("tells what is not recorded when it %s", (_case, costUsd, expected) => {
      expect(
        costBreakdownOf(launches, { costUsd, running: false })?.unrecordedUsd,
      ).toBe(expected);
    });

    test("does not tell what is not recorded while the run goes on", () => {
      expect(
        costBreakdownOf(launches, { costUsd: 5, running: true })?.unrecordedUsd,
      ).toBeNull();
    });
  });
});
