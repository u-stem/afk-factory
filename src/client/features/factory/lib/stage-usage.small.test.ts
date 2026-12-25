import { describe, expect, test } from "bun:test";

import type { StageUsages } from "@/client/features/factory/api/stage-usage-api";
import { stageUsageText } from "@/client/features/factory/lib/stage-usage";

const MINUTE_MS = 60_000;

const USAGES: StageUsages = {
  requirements: null,
  design: {
    count: 12,
    averageCostUsd: 1.84,
    averageActiveMs: 6.9 * MINUTE_MS,
    maxCostUsd: 4.2,
    maxActiveMs: 13 * MINUTE_MS,
    stoppedCount: 2,
  },
  refutation: null,
  refutationAnswer: null,
  mockup: null,
  prePrReview: null,
  prePrReviewTotal: {
    count: 6,
    averageCostUsd: 2.8,
    averageActiveMs: 9 * MINUTE_MS,
    maxCostUsd: 4.1,
    maxActiveMs: 14 * MINUTE_MS,
    stoppedCount: 2,
  },
  prePrFix: null,
  claimCheck: {
    count: 1,
    averageCostUsd: 0.04,
    averageActiveMs: 20_000,
    maxCostUsd: 0.05,
    maxActiveMs: 20_000,
    stoppedCount: 0,
  },
};

describe("stageUsageText", () => {
  test("tells the average, the maximum, the stops and the number of records", () => {
    expect(stageUsageText(USAGES, "design")).toBe(
      "最近の12件: 平均1.8米ドル・6分、最大4.2米ドル・13分。上限で止まったのは2回です。",
    );
  });

  test("tells that the stops of the whole review include the fixed limits of its readers", () => {
    expect(stageUsageText(USAGES, "prePrReviewTotal")).toBe(
      "最近の6件: 平均2.8米ドル・9分、最大4.1米ドル・14分。足した読み手かまとめ役が、固定の上限か全体の上限で止まったのは2回です。",
    );
  });

  test("does not round a small amount down to zero", () => {
    expect(stageUsageText(USAGES, "claimCheck")).toBe(
      "最近の1件: 平均0.1米ドル未満・1分未満、最大0.1米ドル・1分未満。上限で止まったのは0回です。",
    );
  });

  test("says there is no record instead of zero", () => {
    expect(stageUsageText(USAGES, "requirements")).toBe(
      "この工程の記録はまだありません。",
    );
  });

  test("says the limits can still be changed when nothing could be read", () => {
    expect(stageUsageText(null, "design")).toBe(
      "実績を読めませんでした。上限は変えられます。",
    );
  });
});
