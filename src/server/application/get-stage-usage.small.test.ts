import { describe, expect, test } from "bun:test";

import { createGetStageUsage } from "@/server/application/get-stage-usage";
import type { StageUsageRecord } from "@/server/application/ports/stage-usage-source";
import {
  LIMITED_STAGES,
  type LimitedStage,
} from "@/server/domain/stage-limits";

// 頼まれた工程と件数を覚え、`records` の工程だけが記録を持つ読み出し。
function sourceOf(
  records: Partial<Record<LimitedStage, readonly StageUsageRecord[]>>,
) {
  const asked: [LimitedStage, number][] = [];
  const getStageUsage = createGetStageUsage({
    stageUsage: {
      listRecent: (stage, limit) => {
        asked.push([stage, limit]);
        return records[stage] ?? [];
      },
    },
  });
  return { getStageUsage, asked };
}

describe("createGetStageUsage", () => {
  test("sums up the records of a stage", () => {
    const { getStageUsage } = sourceOf({
      design: [
        { costUsd: 1, activeMs: 60_000, stoppedAtLimit: false },
        { costUsd: 4, activeMs: 240_000, stoppedAtLimit: true },
      ],
    });

    expect(getStageUsage().design).toEqual({
      count: 2,
      averageCostUsd: 2.5,
      averageActiveMs: 150_000,
      maxCostUsd: 4,
      maxActiveMs: 240_000,
      stoppedCount: 1,
    });
  });

  test("returns null for every stage without a record", () => {
    const { getStageUsage } = sourceOf({});

    expect(Object.entries(getStageUsage())).toEqual(
      LIMITED_STAGES.map((stage) => [stage, null]),
    );
  });

  test("asks each stage for its latest 20 records", () => {
    const { getStageUsage, asked } = sourceOf({});

    getStageUsage();

    expect(asked).toEqual(LIMITED_STAGES.map((stage) => [stage, 20]));
  });
});
