import { describe, expect, test } from "bun:test";

import { createGetRecentEfforts } from "@/server/application/get-recent-efforts";
import type { CallTotal } from "@/server/domain/run-cost";

function total(model: string | null, effort: string | null): CallTotal {
  return { model, effort, requests: 1, failures: 0, costMicros: 1 };
}

// 起動ごとの集計(新しい順)から、最近の値を読む。
function recentOf(launches: readonly (readonly CallTotal[])[]) {
  return createGetRecentEfforts({
    runLaunches: { listRecentTotalsWithoutEffort: () => launches },
  })();
}

describe("createGetRecentEfforts", () => {
  test("returns the newest effort of each model, the latest model first", () => {
    expect(
      recentOf([
        [total("claude-sonnet-5-6", "medium")],
        [total("claude-opus-5-6", "high"), total("claude-sonnet-5-6", "low")],
        [total("claude-opus-5-6", "low")],
      ]),
    ).toEqual([
      { model: "claude-sonnet-5-6", effort: "medium" },
      { model: "claude-opus-5-6", effort: "high" },
    ]);
  });

  test("uses the first, most expensive effort of a model within a launch", () => {
    expect(
      recentOf([
        [total("claude-opus-5-6", "high"), total("claude-opus-5-6", "low")],
      ]),
    ).toEqual([{ model: "claude-opus-5-6", effort: "high" }]);
  });

  test("looks further back for a model whose newest launch has no effort", () => {
    expect(
      recentOf([
        [total("claude-opus-5-6", null)],
        [total("claude-opus-5-6", "medium")],
      ]),
    ).toEqual([{ model: "claude-opus-5-6", effort: "medium" }]);
  });

  test("leaves out the calls without a model or an effort", () => {
    expect(
      recentOf([
        [total(null, "high"), total("claude-haiku-5-5", null)],
        [total(null, null)],
        [],
      ]),
    ).toEqual([]);
  });

  test("returns three models at most", () => {
    expect(
      recentOf([["a", "b", "c", "d"].map((model) => total(model, "low"))]).map(
        ({ model }) => model,
      ),
    ).toEqual(["a", "b", "c"]);
  });

  test("reads the 200 newest launches", () => {
    const limits: number[] = [];
    createGetRecentEfforts({
      runLaunches: {
        listRecentTotalsWithoutEffort: (limit) => {
          limits.push(limit);
          return [];
        },
      },
    })();

    expect(limits).toEqual([200]);
  });
});
