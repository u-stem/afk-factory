import { describe, expect, test } from "bun:test";

import {
  modelCosts,
  reviewCostRows,
  workCosts,
} from "@/client/features/stats/lib/cost-breakdown";
import {
  emptyMetrics,
  metrics,
  modelCallMetrics,
  prePrReviewMetrics,
  reviewGroup,
} from "@/client/features/stats/lib/metrics.test-support";
import type { BoxedRow } from "@/client/features/stats/lib/stats-view";
import type { Metrics } from "@/shared/api-types";

function shown(rows: readonly BoxedRow[]) {
  return rows.map((row) => [row.label, row.value, row.note]);
}

function spending(byWork: Metrics["spending"]["byWork"]): Metrics["spending"] {
  return {
    totalUsd: Object.values(byWork).reduce((sum, usd) => sum + usd, 0),
    byWork,
  };
}

const SPENT = spending({
  implementation: 120,
  review: 60,
  investigation: 0,
  audit: 20,
});

describe("workCosts", () => {
  test("lists the kinds of work from the most expensive, with their shares", () => {
    expect(shown(workCosts(metrics({ spending: SPENT })).rows)).toEqual([
      ["実装", "$120.00", "60%"],
      ["レビュー", "$60.00", "30%"],
      ["監査", "$20.00", "10%"],
      ["調査", "$0.00", "0%"],
    ]);
  });

  test("draws the share of each kind in the total", () => {
    expect(
      workCosts(metrics({ spending: SPENT })).rows.map((row) => row.bar),
    ).toEqual([
      { percent: 60 },
      { percent: 30 },
      { percent: 10 },
      { percent: 0 },
    ]);
  });

  test("keeps every kind without a share when nothing was spent", () => {
    expect(shown(workCosts(emptyMetrics()).rows)).toEqual([
      ["実装", "$0.00", undefined],
      ["レビュー", "$0.00", undefined],
      ["調査", "$0.00", undefined],
      ["監査", "$0.00", undefined],
    ]);
  });

  test("tells where the reviews before the pull request went", () => {
    const reviewed = metrics({
      prePrReviews: prePrReviewMetrics({
        outcomeCounts: { reviewed: 1, failed: 0, skipped: 0 },
      }),
    });
    expect([workCosts(reviewed).note, workCosts(metrics()).note]).toEqual([
      "実装には PR 前のレビューを含みます。",
      undefined,
    ]);
  });
});

describe("modelCosts", () => {
  const CALLS = modelCallMetrics({
    launches: 5,
    launchesWithRecords: 4,
    models: [
      { model: "claude-opus-4-8", requests: 9, failures: 0, costUsd: 75 },
      { model: "claude-haiku-4-5", requests: 8, failures: 0, costUsd: null },
      { model: null, requests: 2, failures: 0, costUsd: 5 },
    ],
    others: { models: 3, requests: 4, failures: 0, costUsd: 20 },
  });

  test("lists the models in the order given, with their shares in the costs shown", () => {
    expect(shown(modelCosts(CALLS).rows)).toEqual([
      ["claude-opus-4-8", "$75.00", "75%"],
      ["claude-haiku-4-5", "—", undefined],
      ["モデル名なし", "$5.00", "5%"],
      ["そのほか3件", "$20.00", "20%"],
    ]);
  });

  test("subdues the calls without a name and the folded models", () => {
    expect(modelCosts(CALLS).rows.map((row) => row.subdued)).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });

  test("draws a bar only for a cost that is known", () => {
    expect(modelCosts(CALLS).rows.map((row) => row.bar?.percent)).toEqual([
      75,
      undefined,
      5,
      20,
    ]);
  });

  test("gives every row its own id, also to a model named like a folded row", () => {
    const calls = modelCallMetrics({
      models: [
        { model: "others", requests: 1, failures: 0, costUsd: 1 },
        { model: null, requests: 1, failures: 0, costUsd: 1 },
        { model: "null", requests: 1, failures: 0, costUsd: 1 },
      ],
      others: { models: 1, requests: 1, failures: 0, costUsd: 1 },
    });
    const ids = modelCosts(calls).rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(4);
  });

  test.each([
    ["no launch", 0, "この期間に、起動はありません。"],
    [
      "launches without a record",
      3,
      "この期間の起動3件に、記録は届いていません。",
    ],
  ])("says why there is nothing to list (%s)", (_case, launches, text) => {
    expect(modelCosts(modelCallMetrics({ launches }))).toEqual({
      rows: [],
      emptyText: text,
      note: undefined,
    });
  });

  test.each([
    ["all of them", 4108, 4108, undefined],
    ["nearly all of them", 4108, 4105, undefined],
    ["just enough of them", 100, 95, undefined],
    ["too few of them", 100, 94, "記録が届いた起動 94 / 100"],
  ])(
    "tells how many launches delivered records when it was %s",
    (_case, launches, launchesWithRecords, text) => {
      expect(modelCosts({ ...CALLS, launches, launchesWithRecords }).note).toBe(
        text,
      );
    },
  );
});

describe("reviewCostRows", () => {
  const base = metrics().byChange;
  const m = metrics({
    prePrReviews: prePrReviewMetrics({
      outcomeCounts: { reviewed: 188, failed: 2, skipped: 1 },
      costUsdPerReview: 1.5,
    }),
    byChange: {
      ...base,
      reviews: {
        bySize: {
          ...base.reviews.bySize,
          under_50: reviewGroup({ count: 57, costUsdPerReview: 0.5 }),
          "500_or_more": reviewGroup({ count: 277, costUsdPerReview: 2 }),
          unrecorded: reviewGroup({ count: 2, costUsdPerReview: 9 }),
        },
      },
    },
  });

  test("compares the reviews before the pull request with those after it by the size", () => {
    expect(shown(reviewCostRows(m))).toEqual([
      ["PR 前", "$1.50", "188回"],
      ["PR 後（50行未満）", "$0.50", "57回"],
      ["PR 後（50〜199行）", "—", "0回"],
      ["PR 後（200〜499行）", "—", "0回"],
      ["PR 後（500行以上）", "$2.00", "277回"],
    ]);
  });

  test("draws each cost against the highest one", () => {
    expect(reviewCostRows(m).map((row) => row.bar?.percent)).toEqual([
      75,
      25,
      undefined,
      undefined,
      100,
    ]);
  });
});
