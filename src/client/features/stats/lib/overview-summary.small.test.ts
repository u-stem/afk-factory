import { describe, expect, test } from "bun:test";

import {
  emptyMetrics,
  metrics,
  pullRequestGroup,
  reviewMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import {
  overviewOutline,
  overviewSummaries,
} from "@/client/features/stats/lib/overview-summary";
import { shareBar } from "@/client/features/stats/lib/share-bar";
import type { StatsScope } from "@/client/features/stats/lib/stats-scope";
import type { Metrics } from "@/shared/api-types";

const { byChange } = metrics();

const FULL = metrics({
  byChange: {
    ...byChange,
    pullRequests: {
      ...byChange.pullRequests,
      bySize: {
        under_50: pullRequestGroup({
          laterDefects: { numerator: 0, denominator: 20 },
        }),
        "50_to_199": pullRequestGroup({
          laterDefects: { numerator: 1, denominator: 40 },
        }),
        "200_to_499": pullRequestGroup({
          laterDefects: { numerator: 3, denominator: 20 },
        }),
        "500_or_more": pullRequestGroup({
          laterDefects: { numerator: 18, denominator: 109 },
        }),
        unrecorded: pullRequestGroup({
          laterDefects: { numerator: 4, denominator: 4 },
        }),
      },
    },
  },
  reviews: reviewMetrics({ withMust: { numerator: 41, denominator: 345 } }),
  spending: {
    totalUsd: 2000,
    byWork: {
      implementation: 1200,
      review: 640,
      investigation: 10,
      audit: 150,
    },
  },
  stoppedRuns: { numerator: 60, denominator: 513 },
  internalErrors: { count: 2, recording: "partial", since: null },
  unexpectedStops: { count: null, recording: "none", since: null },
});

function rowsOf(numbers: Metrics, tab: string) {
  return overviewSummaries(numbers, {})
    .find((summary) => summary.tab === tab)
    ?.rows.map((row) => [row.label, row.value, row.bar]);
}

describe("overviewSummaries", () => {
  test("has one summary for every other tab, named like the tab", () => {
    expect(
      overviewSummaries(FULL, {}).map((summary) => [
        summary.tab,
        summary.title,
      ]),
    ).toEqual([
      ["quality", "品質"],
      ["costs", "費用"],
      ["failures", "失敗"],
    ]);
  });

  test("compares the later defects of the large changes with the rest", () => {
    expect(rowsOf(FULL, "quality")).toEqual([
      ["後からの不具合（500行以上）", "17%", shareBar(18, 109)],
      ["後からの不具合（500行未満）", "5%", shareBar(4, 80)],
      ["MUST のあるレビュー", "12%", shareBar(41, 345)],
    ]);
  });

  test("splits the cost by the kind of work, the investigations with the audits", () => {
    expect(rowsOf(FULL, "costs")).toEqual([
      ["実装", "$1,200", shareBar(1200, 2000)],
      ["レビュー", "$640", shareBar(640, 2000)],
      ["調査と監査", "$160", shareBar(160, 2000)],
    ]);
  });

  test("tells how many runs stopped and how many errors there were", () => {
    expect(rowsOf(FULL, "failures")).toEqual([
      ["止まった実行", "12%（60 / 513）", shareBar(60, 513)],
      ["内部エラー", "2件", undefined],
      ["予期しない停止", "記録なし", undefined],
    ]);
  });

  test("keeps every row of a period with nothing in it", () => {
    expect(
      overviewSummaries(emptyMetrics(), {}).map((summary) =>
        summary.rows.map((row) => row.value),
      ),
    ).toEqual([
      ["—", "—", "—"],
      ["$0.00", "$0.00", "$0.00"],
      ["—", "0件", "0件"],
    ]);
  });

  test("names the rows that count the whole factory while narrowed", () => {
    const labels = overviewSummaries(FULL, { product: "none" }).flatMap(
      ({ rows }) => rows.map(({ label }) => label),
    );
    expect(labels.filter((label) => label.includes("全体"))).toEqual([
      "内部エラー（ファクトリー全体）",
      "予期しない停止（ファクトリー全体）",
    ]);
  });

  test("holds the width of the value only for the rows that are marked", () => {
    const held = (scope: StatsScope) =>
      overviewSummaries(FULL, scope).flatMap(({ rows }) =>
        rows.flatMap((row) => (row.holdsValueWidth === true ? row.id : [])),
      );
    expect(held({})).toEqual([]);
    expect(held({ product: "none" })).toEqual([
      "internalErrors",
      "unexpectedStops",
    ]);
  });

  test("gives every row its own id", () => {
    const ids = overviewSummaries(FULL, {}).flatMap((summary) =>
      summary.rows.map((row) => row.id),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("overviewOutline", () => {
  test("tells beforehand which rows will have a bar", () => {
    expect(
      overviewOutline({}).map(({ rows }) => rows.map(({ hasBar }) => hasBar)),
    ).toEqual(
      overviewSummaries(FULL, {}).map(({ rows }) =>
        rows.map(({ bar }) => bar !== undefined),
      ),
    );
  });
});
