import { describe, expect, test } from "bun:test";

import {
  CHANGE_SPLIT_OPTIONS,
  changeBreakdown,
  type ChangeSplit,
  changeSplitHandler,
} from "@/client/features/stats/lib/change-breakdown";
import {
  metrics,
  prePrReviewMetrics,
  pullRequestGroup,
  reviewGroup,
} from "@/client/features/stats/lib/metrics.test-support";
import type { Metrics } from "@/shared/api-types";

type Breakdown = Metrics["byChange"];

function withChanges(overrides: {
  readonly bySize?: Partial<Breakdown["pullRequests"]["bySize"]>;
  readonly byFlag?: Partial<Breakdown["pullRequests"]["byFlag"]>;
  readonly byFlagKind?: Partial<Breakdown["pullRequests"]["byFlagKind"]>;
  readonly reviews?: Partial<Breakdown["reviews"]["bySize"]>;
}): Metrics {
  const base = metrics().byChange;
  return metrics({
    byChange: {
      pullRequests: {
        bySize: { ...base.pullRequests.bySize, ...overrides.bySize },
        byFlag: { ...base.pullRequests.byFlag, ...overrides.byFlag },
        byFlagKind: {
          ...base.pullRequests.byFlagKind,
          ...overrides.byFlagKind,
        },
      },
      reviews: { bySize: { ...base.reviews.bySize, ...overrides.reviews } },
    },
  });
}

function rowLabels(source: Metrics, split: ChangeSplit): string[] {
  return changeBreakdown(source, split).table.rows.map((row) => row.label);
}

function columnLabels(split: ChangeSplit): string[] {
  return changeBreakdown(metrics(), split).table.columns.map(
    (column) => column.label,
  );
}

function textsOf(source: Metrics, split: ChangeSplit, rowId: string) {
  return changeBreakdown(source, split)
    .table.rows.find((row) => row.id === rowId)
    ?.cells.map((cell) => [cell.id, cell.text]);
}

const LARGE = pullRequestGroup({
  pullRequestCount: 109,
  mergedCount: 109,
  mergedUntouched: { numerator: 78, denominator: 109 },
  laterDefects: { numerator: 18, denominator: 109 },
});

describe("CHANGE_SPLIT_OPTIONS", () => {
  test("starts with the size of the change", () => {
    expect(CHANGE_SPLIT_OPTIONS.map((option) => option.label)).toEqual([
      "変更の大きさ",
      "注意が必要な変更",
      "PR 前のレビュー",
    ]);
  });
});

describe("changeSplitHandler", () => {
  test("passes a known split on", () => {
    const chosen: string[] = [];
    changeSplitHandler((split) => chosen.push(split))("caution");
    expect(chosen).toEqual(["caution"]);
  });

  test("does nothing for an unknown value", () => {
    const chosen: string[] = [];
    changeSplitHandler((split) => chosen.push(split))("nope");
    expect(chosen).toEqual([]);
  });
});

describe("changeBreakdown by the size", () => {
  test("lists the sizes from small to large, without the unrecorded ones", () => {
    expect(rowLabels(metrics(), "size")).toEqual([
      "50行未満",
      "50〜199行",
      "200〜499行",
      "500行以上",
    ]);
  });

  test("shows the reviews with a MUST too, next to the defects", () => {
    expect(columnLabels("size")).toEqual([
      "マージした PR",
      "後からの不具合",
      "MUST のあるレビュー",
      "人の手を入れずにマージ",
    ]);
  });

  test("puts the numbers of a size in the order of the columns", () => {
    const source = withChanges({
      bySize: { "500_or_more": LARGE },
      reviews: {
        "500_or_more": reviewGroup({
          withMust: { numerator: 38, denominator: 250 },
        }),
      },
    });

    expect(textsOf(source, "size", "500_or_more")).toEqual([
      ["mergedCount", "109"],
      ["laterDefects", "17%"],
      ["withMust", "15%"],
      ["mergedUntouched", "72%"],
    ]);
  });

  test("names the first column after the split for a screen reader", () => {
    expect(changeBreakdown(metrics(), "size").table.rowHeader).toBe(
      "変更の大きさ",
    );
  });
});

describe("changeBreakdown by the caution", () => {
  test("compares the flagged with the rest first, then lists the used kinds from the most merged", () => {
    const source = withChanges({
      byFlagKind: {
        dependencies: pullRequestGroup({ pullRequestCount: 8, mergedCount: 8 }),
        migrations: pullRequestGroup({
          pullRequestCount: 31,
          mergedCount: 31,
        }),
      },
    });

    expect(rowLabels(source, "caution")).toEqual([
      "あり",
      "なし",
      "マイグレーション",
      "依存",
    ]);
  });

  test("leaves out the reviews, which are not split by the caution", () => {
    expect(columnLabels("caution")).toEqual([
      "マージした PR",
      "後からの不具合",
      "人の手を入れずにマージ",
    ]);
  });

  test("shows the numbers of the flagged changes", () => {
    expect(
      textsOf(
        withChanges({ byFlag: { flagged: LARGE } }),
        "caution",
        "flagged",
      ),
    ).toEqual([
      ["mergedCount", "109"],
      ["laterDefects", "17%"],
      ["mergedUntouched", "72%"],
    ]);
  });
});

describe("changeBreakdown by the pre-PR review", () => {
  test("keeps the pull requests without a review as a row", () => {
    expect(rowLabels(metrics(), "prePrReview")).toEqual([
      "MUST の指摘あり",
      "MUST の指摘なし",
      "レビューなし",
    ]);
  });

  test("shows the numbers of the pull requests of a result", () => {
    const source = metrics({
      prePrReviews: prePrReviewMetrics({
        byResult: {
          ...prePrReviewMetrics().byResult,
          with_must: LARGE,
        },
      }),
    });

    expect(textsOf(source, "prePrReview", "with_must")).toEqual([
      ["mergedCount", "109"],
      ["laterDefects", "17%"],
      ["mergedUntouched", "72%"],
    ]);
  });
});

describe("the note of changeBreakdown", () => {
  const unrecorded = pullRequestGroup({ pullRequestCount: 5, mergedCount: 4 });
  const source = withChanges({
    bySize: { unrecorded },
    byFlag: { unrecorded },
  });

  test.each(["size", "caution"] as const)(
    "says how many merges the table leaves out (%s)",
    (split) => {
      expect(changeBreakdown(source, split).note).toBe(
        "変更の記録がない PR 4件は、この表に含みません。",
      );
    },
  );

  test("says nothing when every merge has a record", () => {
    expect(changeBreakdown(metrics(), "size").note).toBeUndefined();
  });

  test("says nothing for the pre-PR review, whose rows hold every merge", () => {
    expect(changeBreakdown(source, "prePrReview").note).toBeUndefined();
  });
});
