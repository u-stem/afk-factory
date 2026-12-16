import { describe, expect, test } from "bun:test";

import {
  computeMetrics,
  computeSeriesMetrics,
  type MetricsInput,
  type ModelCallRow,
  toSeriesMetrics,
} from "@/server/domain/metrics";

const EMPTY: MetricsInput = {
  pullRequests: [],
  startedRuns: [],
  retryCount: 0,
  mergedItemRuns: [],
  reviews: [],
  handedOffFindings: [],
  prePrReviews: { records: [], atPullRequests: [], pairs: [] },
  modelCalls: { launches: 0, launchesWithRecords: 0, models: [] },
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

function withModels(models: readonly ModelCallRow[]): MetricsInput {
  return {
    ...EMPTY,
    modelCalls: { launches: 3, launchesWithRecords: 2, models },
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
