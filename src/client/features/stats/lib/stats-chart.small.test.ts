import { describe, expect, test } from "bun:test";

import { bucket } from "@/client/features/stats/lib/metrics.test-support";
import {
  chartModel,
  MIN_CHART_TOP,
} from "@/client/features/stats/lib/stats-chart";
import type { MetricsSeries } from "@/shared/api-types";

const DAYS: MetricsSeries = {
  by: "day",
  buckets: [
    bucket("2026-12-11", "2026-12-11", 0, 0),
    bucket("2026-12-12", "2026-12-12", 3, 2),
    bucket("2026-12-13", "2026-12-13", 1, 0),
  ],
};

const WEEKS: MetricsSeries = {
  by: "week",
  buckets: [
    bucket("2026-11-23", "2026-11-29", 6, 4),
    bucket("2026-11-30", "2026-12-06", 8, 5),
    bucket("2026-12-07", "2026-12-13", 2, 2),
  ],
};

const TODAY = "2026-12-13";

describe("chartModel", () => {
  test("keeps the order of the buckets, oldest first", () => {
    expect(chartModel(DAYS, TODAY).bars.map((bar) => bar.since)).toEqual([
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ]);
  });

  test("uses the minimum top while the tallest bar is lower", () => {
    expect(chartModel(DAYS, TODAY).top).toBe(MIN_CHART_TOP);
  });

  test("lets the tallest bar set the top once it passes the minimum", () => {
    expect(chartModel(WEEKS, TODAY).top).toBe(8);
  });

  test("splits a bar into the untouched part and the rest", () => {
    const bar = chartModel(DAYS, TODAY).bars[1];
    expect([bar?.untouched, bar?.others]).toEqual([2, 1]);
  });

  test("sizes the parts against the top", () => {
    const bar = chartModel(DAYS, TODAY).bars[1];
    expect([bar?.untouchedPercent, bar?.othersPercent]).toEqual([50, 25]);
  });

  test("draws a bucket without pull requests as no bar", () => {
    const bar = chartModel(DAYS, TODAY).bars[0];
    expect([bar?.ended, bar?.untouchedPercent, bar?.othersPercent]).toEqual([
      0, 0, 0,
    ]);
  });

  test("never lets the rest go below zero", () => {
    const odd: MetricsSeries = {
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 1, 2)],
    };
    expect(chartModel(odd, TODAY).bars[0]?.others).toBe(0);
  });

  test("is empty when no pull request ended in any bucket", () => {
    const none: MetricsSeries = {
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 0, 0)],
    };
    expect(chartModel(none, TODAY).empty).toBe(true);
  });

  test("is not empty when a pull request ended", () => {
    expect(chartModel(DAYS, TODAY).empty).toBe(false);
  });

  test("names a day bucket by its day", () => {
    expect(chartModel(DAYS, TODAY).bars[1]?.label).toBe("12月12日");
  });

  test("names a week bucket by both ends", () => {
    expect(chartModel(WEEKS, TODAY).bars[1]?.label).toBe("11月30日〜12月6日");
  });

  test("names a week bucket of one day by that day", () => {
    const short: MetricsSeries = {
      by: "week",
      buckets: [bucket("2026-12-13", "2026-12-13", 1, 1)],
    };
    expect(chartModel(short, TODAY).bars[0]?.label).toBe("12月13日");
  });

  test("labels the ends of the chart with the first and last day", () => {
    const model = chartModel(WEEKS, TODAY);
    expect([model.startLabel, model.endLabel]).toEqual([
      "11月23日",
      "12月13日",
    ]);
  });

  test("writes the year of a day that is not in the current year", () => {
    const old: MetricsSeries = {
      by: "day",
      buckets: [bucket("2025-12-31", "2025-12-31", 1, 1)],
    };
    expect(chartModel(old, TODAY).startLabel).toBe("2025年12月31日");
  });
});

describe("chartModel without buckets", () => {
  test("has no bars and no labels", () => {
    const model = chartModel({ by: "day", buckets: [] }, TODAY);
    expect([model.bars, model.startLabel, model.endLabel]).toEqual([
      [],
      "",
      "",
    ]);
  });
});
