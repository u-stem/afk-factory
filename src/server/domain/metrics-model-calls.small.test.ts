import { describe, expect, test } from "bun:test";

import {
  computeMetrics,
  computeSeriesMetrics,
  type MetricsInput,
  MODEL_CALL_ROWS,
  type ModelCallRow,
  type ModelEffortCallRow,
} from "@/server/domain/metrics";
import { NO_FAILURE_RECORDS } from "@/server/domain/metrics-failures.test-support";
import { EMPTY_SEND_BACK_INPUT } from "@/server/domain/metrics-send-backs.test-support";
import { toSeriesMetrics } from "@/server/domain/metrics.test-support";

const EMPTY: MetricsInput = {
  pullRequests: [],
  startedRuns: [],
  retryCount: 0,
  mergedItemRuns: [],
  reviews: [],
  handedOffFindings: [],
  prePrReviews: { records: [], atPullRequests: [], pairs: [] },
  modelCalls: {
    launches: 0,
    launchesWithRecords: 0,
    models: [],
    byEffort: [],
    totals: {
      models: 0,
      groups: 0,
      requests: 0,
      failures: 0,
      costUsdMicros: null,
    },
  },
  sendBacks: EMPTY_SEND_BACK_INPUT,
  auditAspects: [],
  droppedAspects: [],
  spending: [],
  failures: NO_FAILURE_RECORDS,
  internalErrorCounts: [],
};

function row(overrides: Partial<ModelCallRow> = {}): ModelCallRow {
  return {
    model: "claude-opus",
    requests: 1,
    failures: 0,
    costUsdMicros: null,
    ...overrides,
  };
}

// 渡した行の合計を、全体の合計にする。行が、全体のすべてである入力。
function totalsOf(models: readonly ModelCallRow[]) {
  const costs = models.flatMap((m) =>
    m.costUsdMicros === null ? [] : [m.costUsdMicros],
  );
  return {
    models: models.length,
    groups: 0,
    requests: models.reduce((total, m) => total + m.requests, 0),
    failures: models.reduce((total, m) => total + m.failures, 0),
    costUsdMicros:
      costs.length === 0 ? null : costs.reduce((total, c) => total + c, 0),
  };
}

function withModels(models: readonly ModelCallRow[]): MetricsInput {
  return {
    ...EMPTY,
    modelCalls: {
      launches: 3,
      launchesWithRecords: 2,
      models,
      byEffort: [],
      totals: totalsOf(models),
    },
  };
}

function modelsOf(models: readonly ModelCallRow[]) {
  return computeMetrics(withModels(models)).modelCalls.models;
}

describe("computeMetrics of the model calls", () => {
  test("has no rows and no launches without records", () => {
    expect(computeMetrics(EMPTY).modelCalls).toEqual({
      launches: 0,
      launchesWithRecords: 0,
      models: [],
      others: null,
      byEffort: { rows: [], others: null },
    });
  });

  test("passes the launch counts through", () => {
    expect(computeMetrics(withModels([])).modelCalls).toMatchObject({
      launches: 3,
      launchesWithRecords: 2,
    });
  });

  test("converts the cost from micro dollars to dollars", () => {
    expect(
      modelsOf([row({ costUsdMicros: 1_500_000 })]).map((m) => m.costUsd),
    ).toEqual([1.5]);
  });

  test("keeps a missing cost as null", () => {
    expect(modelsOf([row()]).map((m) => m.costUsd)).toEqual([null]);
  });

  test("keeps a zero cost as zero", () => {
    expect(modelsOf([row({ costUsdMicros: 0 })]).map((m) => m.costUsd)).toEqual(
      [0],
    );
  });

  test("keeps the counts of a row", () => {
    expect(modelsOf([row({ requests: 7, failures: 2 })])).toEqual([
      { model: "claude-opus", requests: 7, failures: 2, costUsd: null },
    ]);
  });

  test("orders the rows by cost, highest first", () => {
    const models = modelsOf([
      row({ model: "cheap", costUsdMicros: 100 }),
      row({ model: "dear", costUsdMicros: 9_000_000 }),
      row({ model: "middle", costUsdMicros: 500_000 }),
    ]);
    expect(models.map((m) => m.model)).toEqual(["dear", "middle", "cheap"]);
  });

  test("orders equal costs by requests, most first", () => {
    const models = modelsOf([
      row({ model: "few", requests: 2, costUsdMicros: 100 }),
      row({ model: "many", requests: 9, costUsdMicros: 100 }),
    ]);
    expect(models.map((m) => m.model)).toEqual(["many", "few"]);
  });

  test("orders equal costs and requests by name", () => {
    const models = modelsOf([
      row({ model: "b-model", costUsdMicros: 100 }),
      row({ model: "a-model", costUsdMicros: 100 }),
    ]);
    expect(models.map((m) => m.model)).toEqual(["a-model", "b-model"]);
  });

  test("treats a missing cost like zero when ordering", () => {
    const models = modelsOf([
      row({ model: "no-cost", requests: 9 }),
      row({ model: "some-cost", requests: 1, costUsdMicros: 10 }),
    ]);
    expect(models.map((m) => m.model)).toEqual(["some-cost", "no-cost"]);
  });

  test("puts the row without a model name last", () => {
    const models = modelsOf([
      row({ model: null, requests: 99, costUsdMicros: 9_000_000 }),
      row({ model: "named", requests: 1, costUsdMicros: 1 }),
    ]);
    expect(models.map((m) => m.model)).toEqual(["named", null]);
  });

  test("keeps the row without a model name last when it comes last", () => {
    const models = modelsOf([
      row({ model: "named", requests: 1, costUsdMicros: 1 }),
      row({ model: null, requests: 99, costUsdMicros: 9_000_000 }),
    ]);
    expect(models.map((m) => m.model)).toEqual(["named", null]);
  });

  test("keeps names that are already in order", () => {
    const models = modelsOf([
      row({ model: "a-model", costUsdMicros: 100 }),
      row({ model: "b-model", costUsdMicros: 100 }),
    ]);
    expect(models.map((m) => m.model)).toEqual(["a-model", "b-model"]);
  });

  test("keeps two rows without a name in the order given", () => {
    const models = modelsOf([
      row({ model: null, requests: 3 }),
      row({ model: null, requests: 3, failures: 1 }),
    ]);
    expect(models.map((m) => m.failures)).toEqual([0, 1]);
  });

  test("does not change the order of the input rows", () => {
    const input = [row({ model: "b" }), row({ model: "a" })];
    modelsOf(input);
    expect(input.map((m) => m.model)).toEqual(["b", "a"]);
  });
});

describe("the series metrics", () => {
  test("do not carry the model calls", () => {
    expect("modelCalls" in computeSeriesMetrics(EMPTY)).toBe(false);
  });

  test("are cut from the metrics without the model calls", () => {
    expect("modelCalls" in toSeriesMetrics(computeMetrics(EMPTY))).toBe(false);
  });
});

// 名前の違う、n 個のモデルの行。費用は、名前の番号が小さいほど高い。
function manyRows(count: number): ModelCallRow[] {
  return Array.from({ length: count }, (_, index) =>
    row({
      model: `model-${String(index).padStart(4, "0")}`,
      requests: 2,
      failures: 1,
      costUsdMicros: (count - index) * 1000,
    }),
  );
}

describe("computeMetrics of the model calls with many models", () => {
  const others = (models: readonly ModelCallRow[]) =>
    computeMetrics(withModels(models)).modelCalls.others;

  test("keeps 20 rows as they are", () => {
    expect(modelsOf(manyRows(MODEL_CALL_ROWS))).toHaveLength(20);
  });

  test("folds nothing at exactly 20 models", () => {
    expect(others(manyRows(MODEL_CALL_ROWS))).toBeNull();
  });

  test("keeps the first 20 rows by the order at 21 models", () => {
    expect(modelsOf(manyRows(MODEL_CALL_ROWS + 1)).map((m) => m.model)).toEqual(
      manyRows(MODEL_CALL_ROWS).map((m) => m.model),
    );
  });

  test("folds the 21st model into one row of others", () => {
    expect(others(manyRows(MODEL_CALL_ROWS + 1))).toEqual({
      models: 1,
      requests: 2,
      failures: 1,
      costUsd: 0.001,
    });
  });

  test("sums the folded models of a long list", () => {
    expect(others(manyRows(5000))).toEqual({
      models: 4980,
      requests: 2 * 4980,
      failures: 4980,
      costUsd: (4980 * 4981 * 500) / 1e6,
    });
  });

  test("keeps the cap on the rows of a long list", () => {
    expect(modelsOf(manyRows(5000))).toHaveLength(20);
  });

  test("keeps the sum of the kept rows and the others equal to the totals", () => {
    const calls = computeMetrics(withModels(manyRows(300))).modelCalls;
    const requests =
      calls.models.reduce((total, m) => total + m.requests, 0) +
      (calls.others?.requests ?? 0);

    expect(requests).toBe(600);
  });

  test("takes the others from the totals when the rows were cut before", () => {
    // 読み込みが、行を途中で打ち切った入力。行は 25 で、全体は 3000 のモデルである。
    const models = manyRows(25);
    const input: MetricsInput = {
      ...EMPTY,
      modelCalls: {
        launches: 1,
        launchesWithRecords: 1,
        models,
        byEffort: [],
        totals: {
          models: 3000,
          groups: 0,
          requests: 6000,
          failures: 3000,
          costUsdMicros: 9_000_000,
        },
      },
    };
    const kept = models.slice(0, MODEL_CALL_ROWS);
    const keptCost = kept.reduce(
      (total, m) => total + (m.costUsdMicros ?? 0),
      0,
    );

    expect(computeMetrics(input).modelCalls.others).toEqual({
      models: 2980,
      requests: 6000 - 40,
      failures: 3000 - 20,
      costUsd: (9_000_000 - keptCost) / 1e6,
    });
  });

  test("keeps the cost of the others null when nothing carried a cost", () => {
    const models = manyRows(21).map((m) => ({ ...m, costUsdMicros: null }));

    expect(others(models)?.costUsd).toBeNull();
  });

  test("subtracts only the kept rows that have a cost from the total cost", () => {
    // 費用のある19行の後に、費用のない行が2つ。費用のない1つ目は、20行目に残り、2つ目がまとめられる。
    const models = [
      ...manyRows(19),
      row({ model: "free-a", requests: 5, costUsdMicros: null }),
      row({ model: "free-b", requests: 1, costUsdMicros: null }),
    ];

    expect(others(models)).toMatchObject({ models: 1, costUsd: 0 });
  });

  test("folds the row without a name when it falls beyond the cap", () => {
    const models = [...manyRows(20), row({ model: null, requests: 4 })];

    expect(others(models)).toMatchObject({ models: 1, requests: 4 });
  });
});

function pair(overrides: Partial<ModelEffortCallRow> = {}): ModelEffortCallRow {
  return { ...row(), effort: "high", ...overrides };
}

function byEffortOf(
  byEffort: readonly ModelEffortCallRow[],
  groups = byEffort.length,
) {
  return computeMetrics({
    ...EMPTY,
    modelCalls: {
      launches: 3,
      launchesWithRecords: 2,
      models: [],
      byEffort,
      totals: { ...totalsOf(byEffort), groups },
    },
  }).modelCalls.byEffort;
}

// 組の違う、n 個の行。モデルは1つで、effort が違う。費用は、番号が小さいほど高い。
function manyPairs(count: number): ModelEffortCallRow[] {
  return Array.from({ length: count }, (_, index) =>
    pair({
      effort: `effort-${String(index).padStart(4, "0")}`,
      requests: 2,
      failures: 1,
      costUsdMicros: (count - index) * 1000,
    }),
  );
}

describe("computeMetrics of the model calls by effort", () => {
  test("keeps the two efforts of one model as two rows", () => {
    expect(
      byEffortOf([
        pair({ effort: "medium", costUsdMicros: 1_000_000 }),
        pair({ effort: "high", costUsdMicros: 2_500_000, failures: 1 }),
      ]).rows,
    ).toEqual([
      {
        model: "claude-opus",
        effort: "high",
        requests: 1,
        failures: 1,
        costUsd: 2.5,
      },
      {
        model: "claude-opus",
        effort: "medium",
        requests: 1,
        failures: 0,
        costUsd: 1,
      },
    ]);
  });

  test("keeps a row without an effort, even with failures only", () => {
    expect(
      byEffortOf([pair({ effort: null, requests: 0, failures: 2 })]).rows,
    ).toEqual([
      {
        model: "claude-opus",
        effort: null,
        requests: 0,
        failures: 2,
        costUsd: null,
      },
    ]);
  });

  test.each([
    [["medium", null, "high"]],
    [[null, "high", "medium"]],
    [["high", "medium", null]],
  ])(
    "orders equal rows of a model by the effort, the missing one last: %j",
    (efforts) => {
      expect(
        byEffortOf(efforts.map((effort) => pair({ effort }))).rows.map(
          (r) => r.effort,
        ),
      ).toEqual(["high", "medium", null]);
    },
  );

  test("puts the rows without a model name last", () => {
    expect(
      byEffortOf([
        pair({ model: null, costUsdMicros: 9_000_000 }),
        pair({ effort: null, costUsdMicros: 1 }),
      ]).rows.map((r) => r.model),
    ).toEqual(["claude-opus", null]);
  });

  test("folds nothing at exactly 20 pairs", () => {
    expect(byEffortOf(manyPairs(MODEL_CALL_ROWS)).others).toBeNull();
  });

  test("folds the pairs beyond the cap and counts them", () => {
    const { rows, others } = byEffortOf(manyPairs(MODEL_CALL_ROWS + 2));

    expect([rows.length, others]).toEqual([
      20,
      { groups: 2, requests: 4, failures: 2, costUsd: 0.003 },
    ]);
  });

  test("takes the others from the totals when the rows were cut before", () => {
    const pairs = manyPairs(25);
    const { others } = computeMetrics({
      ...EMPTY,
      modelCalls: {
        launches: 1,
        launchesWithRecords: 1,
        models: [],
        byEffort: pairs,
        totals: {
          models: 1,
          groups: 3000,
          requests: 6000,
          failures: 3000,
          costUsdMicros: null,
        },
      },
    }).modelCalls.byEffort;

    expect(others).toEqual({
      groups: 2980,
      requests: 5960,
      failures: 2980,
      costUsd: null,
    });
  });
});
