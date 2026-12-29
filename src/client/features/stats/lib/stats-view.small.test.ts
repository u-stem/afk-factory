import { describe, expect, test } from "bun:test";

import {
  bucket,
  emptyMetrics,
  metrics,
  metricsBucket,
  prePrReviewMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import { shareBar } from "@/client/features/stats/lib/share-bar";
import { NO_VALUE } from "@/client/features/stats/lib/stat-format";
import {
  TREND_METRIC_IDS,
  type TrendMetricId,
} from "@/client/features/stats/lib/stats-chart";
import {
  costDetails,
  type DetailColumns,
  failureDetails,
  qualityDetails,
  statTile,
  tileName,
} from "@/client/features/stats/lib/stats-view";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

// 区切りは、大きな数字の値には関わらない。値の試験は区切りのない並びで行い、小さな推移の試験だけが並びを渡す。
const NO_BUCKETS: MetricsSeries = { by: "day", buckets: [] };

const NOW = new Date("2026-12-25T03:00:00.000Z");

function tileOf(
  id: TrendMetricId,
  numbers: Metrics = metrics(),
  series: MetricsSeries = NO_BUCKETS,
) {
  return statTile(id, { metrics: numbers, series }, NOW);
}

function textOf(value: readonly { readonly text: string }[]): string {
  return value.map((part) => part.text).join("");
}

// 名前、値、小さな行。
function shownOf(id: TrendMetricId, numbers?: Metrics, series?: MetricsSeries) {
  const { label, value, detail } = tileOf(id, numbers, series);
  return [label, textOf(value), detail];
}

type Reviews = Metrics["reviews"];

// 報告を残したレビューがある期間のレビューの数字。割合の分母は12で、レビューの回数より小さい。
function reviews(overrides: Partial<Reviews> = {}): Reviews {
  return {
    count: 14,
    executedCount: 2,
    readOnlyCount: 12,
    costUsdPerReview: 0.5,
    costUsdPerExecutedReview: 0.8,
    costUsdPerReadOnlyReview: 0.3,
    activeMsPerReview: 6 * 60_000,
    findingCounts: { must: 5, nits: 5, imo: 0, q: 5 },
    mustDepthCounts: { reproduced: 1, traced: 2, guessed: 1, unrecorded: 1 },
    findingTotal: 15,
    withoutFindings: { numerator: 7, denominator: 12 },
    withMust: { numerator: 5, denominator: 12 },
    findingOutcomes: {
      handedOffCount: 0,
      counts: {
        fixed: 0,
        declined: 0,
        answered: 0,
        failed: 0,
        fixing: 0,
        undetermined: 0,
      },
      countsByLabel: {
        must: {
          fixed: 0,
          declined: 0,
          answered: 0,
          failed: 0,
          fixing: 0,
          undetermined: 0,
        },
        imo: {
          fixed: 0,
          declined: 0,
          answered: 0,
          failed: 0,
          fixing: 0,
          undetermined: 0,
        },
        nits: {
          fixed: 0,
          declined: 0,
          answered: 0,
          failed: 0,
          fixing: 0,
          undetermined: 0,
        },
        q: {
          fixed: 0,
          declined: 0,
          answered: 0,
          failed: 0,
          fixing: 0,
          undetermined: 0,
        },
      },
    },
    ...overrides,
  };
}

function rowsOf(columns: DetailColumns) {
  return columns.flat().flatMap((group) => group.rows);
}

describe("statTile", () => {
  const FULL = metrics({
    laterDefects: { numerator: 2, denominator: 10 },
    reviews: reviews(),
  });

  test.each([
    ["mergedCount", ["マージした PR", "10", "閉じた PR 2"]],
    [
      "mergedUntouched",
      ["人の手を入れずにマージ", "67%", "PR 8\u00a0/\u00a012"],
    ],
    ["laterDefects", ["後からの不具合", "20%", "PR 2\u00a0/\u00a010"]],
    ["costUsdPerMerge", ["マージ1件あたりの費用", "$2.31", "マージ10件"]],
    ["reviewCount", ["レビューの回数", "14", undefined]],
    ["costUsdPerReview", ["レビュー1回あたりの費用", "$0.50", undefined]],
    [
      "withoutFindings",
      ["指摘のないレビュー", "58%", "レビュー 7\u00a0/\u00a012"],
    ],
    ["withMust", ["MUST のあるレビュー", "42%", "レビュー 5\u00a0/\u00a012"]],
    ["stoppedRuns", ["止まった実行", "7%", "実行 1\u00a0/\u00a014"]],
    ["medianMsInReview", ["確認待ちの時間の中央値", "1時間30分", undefined]],
  ] as const)(
    "shows the name, the value and the small line (%s)",
    (id, shown) => {
      expect(shownOf(id, FULL)).toEqual([...shown]);
    },
  );

  test("shows a small base as a count and names only what was counted", () => {
    const few = metrics({ stoppedRuns: { numerator: 2, denominator: 3 } });
    expect(shownOf("stoppedRuns", few)).toEqual([
      "止まった実行",
      "2 / 3",
      "実行",
    ]);
  });

  test("shows the total cost with the cost of a day of the period", () => {
    const month: MetricsSeries = {
      by: "week",
      buckets: [
        metricsBucket("2026-12-01", "2026-12-07"),
        metricsBucket("2026-12-08", "2026-12-10"),
      ],
    };
    const spent = metrics({
      spending: {
        totalUsd: 2272.5,
        byWork: {
          implementation: 2272.5,
          review: 0,
          investigation: 0,
          audit: 0,
        },
      },
    });
    expect(shownOf("totalCost", spent, month)).toEqual([
      "費用の合計",
      "$2,273",
      "1日あたり $227",
    ]);
  });

  test("leaves out the cost of a day without a period to divide by", () => {
    expect(shownOf("totalCost")).toEqual(["費用の合計", "$21.50", undefined]);
  });

  test("shows zero merges and reviews as zero, not as a dash", () => {
    const none = emptyMetrics();
    expect([
      textOf(tileOf("mergedCount", none).value),
      textOf(tileOf("reviewCount", none).value),
    ]).toEqual(["0", "0"]);
  });

  test.each([
    "mergedUntouched",
    "laterDefects",
    "costUsdPerMerge",
    "costUsdPerReview",
    "withoutFindings",
    "withMust",
    "stoppedRuns",
    "medianMsInReview",
  ] as const)(
    "shows a dash without a line under it when it cannot be given (%s)",
    (id) => {
      const { value, detail } = tileOf(id, emptyMetrics());
      expect([value, detail]).toEqual([NO_VALUE, undefined]);
    },
  );

  test("tells how much of the period has a record", () => {
    const partial = metrics({
      internalErrors: {
        count: 10,
        recording: "partial",
        since: "2026-12-10T03:00:00.000Z",
      },
    });
    expect(shownOf("internalErrors", partial)).toEqual([
      "内部エラー",
      "10件以上",
      "12月10日からの記録",
    ]);
  });

  test("shows a number without a record like one that cannot be given", () => {
    const unrecorded = metrics({
      unexpectedStops: {
        count: null,
        recording: "none",
        since: "2026-12-10T03:00:00.000Z",
      },
    });
    expect(tileOf("unexpectedStops", unrecorded).value).toEqual([
      { text: "記録なし", kind: "none" },
    ]);
  });

  test("keeps the id of every number that can be charted", () => {
    expect(TREND_METRIC_IDS.map((id) => tileOf(id).id)).toEqual([
      ...TREND_METRIC_IDS,
    ]);
  });
});

// まとまりを、鍵で取り出す。列の並びは、並びの試験だけが見る。
function groupOf(columns: DetailColumns, id: string) {
  return columns.flat().find((group) => group.id === id);
}

function pairsOf(columns: DetailColumns, id: string) {
  return groupOf(columns, id)?.rows.map((row) => [row.label, row.value]);
}

function titlesOf(columns: DetailColumns) {
  return columns.map((groups) => groups.map((group) => group.title));
}

describe("qualityDetails", () => {
  test("puts the reviews on the left and what they found on the right", () => {
    expect(titlesOf(qualityDetails(metrics()))).toEqual([
      ["PR", "レビュー", "指摘の結果", "PR 前のレビュー"],
      [
        "マージの後",
        "指摘",
        "PR 前のレビューの指摘",
        "PR 前と PR 後の突き合わせ",
      ],
    ]);
  });

  test("lists the counts of pull requests, with only the close reasons that were used", () => {
    expect(pairsOf(qualityDetails(metrics()), "pullRequests")).toEqual([
      ["PR の件数", "12"],
      ["マージした", "10"],
      ["人がコミットを足さずにマージ", "75%（9 / 12）"],
      ["閉じた", "2"],
      ["閉じた理由: 方針違い", "1"],
      ["閉じた理由: まだ選んでいない", "1"],
    ]);
  });

  test("leaves out the close reasons when nothing was closed", () => {
    const group = groupOf(
      qualityDetails(metrics({ closedCount: 0, mergedCount: 12 })),
      "pullRequests",
    );
    expect(group?.rows.length).toBe(4);
  });

  test("writes what happened after the merge", () => {
    expect(pairsOf(qualityDetails(metrics()), "afterMerge")).toEqual([
      ["マージ後の CI が失敗した割合", "0 / 3"],
    ]);
  });

  test("writes the splits of the reviews without the numbers of the tiles", () => {
    expect(
      pairsOf(qualityDetails(metrics({ reviews: reviews() })), "reviews"),
    ).toEqual([
      ["コードを動かしたレビュー", "2"],
      ["読むだけのレビュー", "12"],
      ["レビュー1回あたりの動いていた時間", "6分"],
    ]);
  });

  test("writes the findings with the base of the ratios first", () => {
    expect(
      pairsOf(qualityDetails(metrics({ reviews: reviews() })), "findings"),
    ).toEqual([
      ["指摘を数えたレビュー", "12"],
      ["指摘の件数", "15"],
      ["MUST の指摘", "5"],
      ["MUST（再現した）の指摘", "1"],
      ["MUST（道筋を示した）の指摘", "2"],
      ["MUST（推測）の指摘", "1"],
      ["MUST（深さの記録なし）の指摘", "1"],
      ["NITS の指摘", "5"],
      ["IMO の指摘", "0"],
      ["Q の指摘", "5"],
    ]);
  });

  test("keeps every row of the reviews when there is none", () => {
    expect(
      groupOf(qualityDetails(metrics()), "reviews")?.rows.map(
        (row) => row.value,
      ),
    ).toEqual(["0", "0", "—"]);
  });

  test("keeps every row of the findings when there is none", () => {
    expect(
      groupOf(qualityDetails(metrics()), "findings")?.rows.map(
        (row) => row.value,
      ),
    ).toEqual(Array.from({ length: 10 }, () => "0"));
  });

  test("gives every row its own id", () => {
    const ids = rowsOf(qualityDetails(metrics())).map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("does not repeat a number of the headline tiles", () => {
    // 見出しの数字の値が、行の値に現れないことを、数字ごとに違う値で確かめる。名前では比べない。
    // 分母(23)は、「指摘を数えたレビュー」の行の値で、見出しの数字の値ではない。
    const m = metrics({
      laterDefects: { numerator: 11, denominator: 48 },
      reviews: reviews({
        count: 4321,
        withoutFindings: { numerator: 17, denominator: 23 },
        withMust: { numerator: 9, denominator: 23 },
      }),
    });
    const shown = ["11 / 48", "4321", "17 / 23", "9 / 23"];
    expect(
      rowsOf(qualityDetails(m)).filter((row) =>
        shown.some((text) => row.value.includes(text)),
      ),
    ).toEqual([]);
  });
});

describe("costDetails", () => {
  const m = metrics({
    spending: {
      totalUsd: 200,
      byWork: { implementation: 120, review: 60, investigation: 0, audit: 20 },
    },
    reviews: reviews(),
    prePrReviews: prePrReviewMetrics({ costUsdPerReview: 1.25 }),
  });

  test("puts the kinds of work on the left and the cost of one review on the right", () => {
    expect(titlesOf(costDetails(m))).toEqual([
      ["作業の種類ごとの費用"],
      ["1回あたりの費用"],
    ]);
  });

  test("writes the cost of each kind of work, with nothing spent as zero", () => {
    expect(pairsOf(costDetails(m), "spending")).toEqual([
      ["実装", "$120.00"],
      ["レビュー", "$60.00"],
      ["調査", "$0.00"],
      ["監査", "$20.00"],
    ]);
  });

  test("draws the share of each kind of work in the total", () => {
    expect(
      groupOf(costDetails(m), "spending")?.rows.map((row) => row.bar),
    ).toEqual([
      shareBar(120, 200),
      shareBar(60, 200),
      shareBar(0, 200),
      shareBar(20, 200),
    ]);
  });

  test("writes the cost of one review by its kind", () => {
    expect(pairsOf(costDetails(m), "costPerReview")).toEqual([
      ["コードを動かしたレビューの費用", "$0.80"],
      ["読むだけのレビューの費用", "$0.30"],
      ["PR 前のレビュー1回あたりの費用", "$1.25"],
    ]);
  });
});

type Outcomes = Reviews["findingOutcomes"];

// 渡した指摘が12件ある期間の、指摘の結果。
function outcomes(overrides: Partial<Outcomes["counts"]> = {}): Outcomes {
  const counts = {
    fixed: 7,
    declined: 2,
    answered: 1,
    failed: 1,
    fixing: 1,
    undetermined: 0,
    ...overrides,
  };
  const { findingOutcomes } = metrics().reviews;
  return {
    ...findingOutcomes,
    handedOffCount: Object.values(counts).reduce((a, b) => a + b, 0),
    counts,
  };
}

function outcomeRows(findingOutcomes: Outcomes) {
  const columns = qualityDetails(
    metrics({ reviews: reviews({ findingOutcomes }) }),
  );
  return groupOf(columns, "findingOutcomes")?.rows ?? [];
}

describe("qualityDetails of the outcomes of the findings", () => {
  test("writes the handed off findings first and each outcome as a ratio of them", () => {
    expect(
      outcomeRows(outcomes()).map((row) => [row.label, row.value]),
    ).toEqual([
      ["元のタスクに渡した指摘", "12"],
      ["修正済みの指摘", "58%（7 / 12）"],
      ["見送りの指摘", "17%（2 / 12）"],
      ["回答済みの指摘", "8%（1 / 12）"],
      ["修正に失敗した指摘", "8%（1 / 12）"],
      ["修正中の指摘", "8%（1 / 12）"],
    ]);
  });

  test("writes a small base as counts", () => {
    const small = outcomes({
      fixed: 2,
      declined: 1,
      answered: 0,
      failed: 0,
      fixing: 0,
    });

    expect(outcomeRows(small).map((row) => row.value)).toEqual([
      "3",
      "2 / 3",
      "1 / 3",
      "0 / 3",
      "0 / 3",
      "0 / 3",
    ]);
  });

  test("writes dashes for the ratios when nothing was handed off", () => {
    expect(
      outcomeRows(
        outcomes({ fixed: 0, declined: 0, answered: 0, failed: 0, fixing: 0 }),
      ).map((row) => row.value),
    ).toEqual(["0", "—", "—", "—", "—", "—"]);
  });

  test("leaves the findings without a state out of the rows", () => {
    expect(
      outcomeRows(outcomes({ undetermined: 3 })).map((row) => row.id),
    ).not.toContain("findingOutcome.undetermined");
  });

  test("still counts the findings without a state in the base", () => {
    expect(outcomeRows(outcomes({ undetermined: 3 }))[0]?.value).toBe("15");
  });

  test("keeps every row when nothing was handed off", () => {
    expect(
      outcomeRows(metrics().reviews.findingOutcomes).map((row) => row.value),
    ).toEqual(["0", "—", "—", "—", "—", "—"]);
  });

  test("gives every row its own id", () => {
    const ids = outcomeRows(outcomes()).map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

type PrePr = Metrics["prePrReviews"];

// PR 前のレビューを記録した期間の数字。レビューが5回、終えられなかったものが2回、見送ったものが1回ある。
function prePr(overrides: Partial<PrePr> = {}): PrePr {
  return prePrReviewMetrics({
    outcomeCounts: { reviewed: 5, failed: 2, skipped: 1 },
    failureReasonCounts: {
      ...prePrReviewMetrics().failureReasonCounts,
      budget_cap: 1,
      no_report: 1,
    },
    skipReasonCounts: { empty_diff: 1, budget_short: 0, time_short: 0 },
    findingCounts: { must: 2, nits: 4, imo: 3, q: 1 },
    mustDepthCounts: { reproduced: 0, traced: 1, guessed: 1, unrecorded: 0 },
    findingTotal: 10,
    withoutFindings: { numerator: 1, denominator: 4 },
    withMust: { numerator: 2, denominator: 4 },
    agreement: {
      pairCount: 12,
      bothMust: 3,
      preOnlyMust: 1,
      postOnlyMust: 2,
      neitherMust: 6,
    },
    ...overrides,
  });
}

function prePrGroup(
  id: string,
  source: Metrics = metrics({ prePrReviews: prePr() }),
) {
  return groupOf(qualityDetails(source), id);
}

function valuesOf(id: string, source?: Metrics) {
  return prePrGroup(id, source)?.rows.map((one) => [one.label, one.value]);
}

describe("qualityDetails of the pre-PR reviews", () => {
  test("writes the outcomes and the reasons that were used", () => {
    expect(valuesOf("prePrReviews")).toEqual([
      ["PR 前にレビューした", "5"],
      ["PR 前のレビューを終えられなかった", "2"],
      ["終えられなかった理由: レビューの金額の上限", "1"],
      ["終えられなかった理由: 報告が得られない", "1"],
      ["PR 前のレビューを見送った", "1"],
      ["見送った理由: 差分が空", "1"],
    ]);
  });

  test("leaves out the reasons that were not used", () => {
    expect(valuesOf("prePrReviews", metrics())).toEqual([
      ["PR 前にレビューした", "0"],
      ["PR 前のレビューを終えられなかった", "0"],
      ["PR 前のレビューを見送った", "0"],
    ]);
  });

  test("writes the findings with the base of the ratios first, and every label", () => {
    expect(valuesOf("prePrFindings")).toEqual([
      ["PR 前の指摘を数えたレビュー", "4"],
      ["PR 前の指摘のないレビュー", "1 / 4"],
      ["PR 前の MUST のあるレビュー", "2 / 4"],
      ["PR 前の MUST の指摘", "2"],
      ["PR 前の MUST（道筋を示した）の指摘", "1"],
      ["PR 前の MUST（推測）の指摘", "1"],
      ["PR 前の MUST（深さの記録なし）の指摘", "0"],
      ["PR 前の NITS の指摘", "4"],
      ["PR 前の IMO の指摘", "3"],
      ["PR 前の Q の指摘", "1"],
    ]);
  });

  test("writes the ratios of the findings by the ratio rule of the screen", () => {
    const source = metrics({
      prePrReviews: prePr({
        withoutFindings: { numerator: 3, denominator: 12 },
        withMust: { numerator: 8, denominator: 12 },
      }),
    });

    expect(valuesOf("prePrFindings", source)?.slice(1, 3)).toEqual([
      ["PR 前の指摘のないレビュー", "25%（3 / 12）"],
      ["PR 前の MUST のあるレビュー", "67%（8 / 12）"],
    ]);
  });

  test("writes the agreement as the ratios of the pairs, with the count of the pairs first", () => {
    expect(valuesOf("prePrAgreement")).toEqual([
      ["PR 前と PR 後の両方をレビューした PR", "12"],
      ["PR 前も PR 後も MUST あり", "25%（3 / 12）"],
      ["PR 前だけ MUST あり", "8%（1 / 12）"],
      ["PR 後だけ MUST あり", "17%（2 / 12）"],
      ["PR 前も PR 後も MUST なし", "50%（6 / 12）"],
    ]);
  });

  test("writes a small number of pairs as counts", () => {
    const source = metrics({
      prePrReviews: prePr({
        agreement: {
          pairCount: 3,
          bothMust: 1,
          preOnlyMust: 0,
          postOnlyMust: 1,
          neitherMust: 1,
        },
      }),
    });

    expect(
      valuesOf("prePrAgreement", source)?.map(([, value]) => value),
    ).toEqual(["3", "1 / 3", "0 / 3", "1 / 3", "1 / 3"]);
  });

  test("keeps every row of the agreement without pairs, with dashes", () => {
    expect(
      valuesOf("prePrAgreement", metrics())?.map(([, value]) => value),
    ).toEqual(["0", "—", "—", "—", "—"]);
  });

  test("keeps the same number of rows in the groups of a period that never had a pre-PR review", () => {
    expect(
      ["prePrFindings", "prePrAgreement"].map(
        (id) => prePrGroup(id, metrics())?.rows.length,
      ),
    ).toEqual([10, 5]);
  });

  test("gives every row its own id", () => {
    const ids = rowsOf(
      qualityDetails(metrics({ reviews: reviews(), prePrReviews: prePr() })),
    ).map((one) => one.id);

    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the small trend of a tile", () => {
  const days: MetricsSeries = {
    by: "day",
    buckets: [
      bucket("2026-12-11", "2026-12-11", 2, 1),
      bucket("2026-12-12", "2026-12-12", 4, 2),
      bucket("2026-12-13", "2026-12-13", 0, 0),
    ],
  };

  test("draws a count as mini bars", () => {
    expect(tileOf("mergedUntouched", metrics(), days).sparkline).toEqual({
      form: "bars",
      heights: [50, 100, 0],
    });
  });

  test.each(["medianMsInReview", "costUsdPerMerge"] as const)(
    "draws an average as a line (%s)",
    (id) => {
      expect(tileOf(id, metrics(), days).sparkline?.form).toBe("line");
    },
  );

  test("draws nothing with fewer than two buckets that have a value", () => {
    const one: MetricsSeries = {
      by: "day",
      buckets: [
        metricsBucket("2026-12-12", "2026-12-12"),
        metricsBucket("2026-12-13", "2026-12-13", { costUsdPerMerge: 1 }),
      ],
    };
    expect(tileOf("costUsdPerMerge", metrics(), one).sparkline).toBeUndefined();
  });
});

describe("tileName", () => {
  test("joins the label, the value and the small line", () => {
    expect(tileName(tileOf("mergedUntouched"))).toBe(
      "人の手を入れずにマージ 67% PR 8\u00a0/\u00a012",
    );
  });

  test("leaves out the small line when there is none", () => {
    expect(tileName(tileOf("reviewCount"))).toBe("レビューの回数 0");
  });
});

function barIds(columns: DetailColumns): string[] {
  return rowsOf(columns)
    .filter((row) => row.bar !== undefined)
    .map((row) => row.id);
}

function barOf(columns: DetailColumns, id: string) {
  return rowsOf(columns).find((row) => row.id === id)?.bar;
}

describe("the share bars of the pull requests", () => {
  test("draws the share of a close reason in the closed pull requests", () => {
    const m = metrics({
      closedCount: 4,
      closeReasonCounts: {
        intent: 0,
        approach: 1,
        defect: 3,
        too_big: 0,
        other: 0,
        unset: 0,
      },
    });

    expect(barOf(qualityDetails(m), "closeReason.approach")).toEqual(
      shareBar(1, 4),
    );
  });

  test.each([
    "pullRequestCount",
    "mergedCount",
    "closedCount",
    "postMergeCiFailures",
  ])("puts no bar on a number that is not a part of a split (%s)", (id) => {
    expect(barOf(qualityDetails(metrics()), id)).toBeUndefined();
  });
});

describe("the share bars of the review details", () => {
  const full = metrics({
    closedCount: 0,
    closeReasonCounts: {
      intent: 0,
      approach: 0,
      defect: 0,
      too_big: 0,
      other: 0,
      unset: 0,
    },
    reviews: reviews({ findingOutcomes: outcomes() }),
    prePrReviews: prePr(),
  });

  test("puts a bar on the four kinds of findings, the outcomes and the agreement", () => {
    expect(barIds(qualityDetails(full))).toEqual([
      "findingOutcome.fixed",
      "findingOutcome.declined",
      "findingOutcome.answered",
      "findingOutcome.failed",
      "findingOutcome.fixing",
      "finding.must",
      "finding.must.reproduced",
      "finding.must.traced",
      "finding.must.guessed",
      "finding.must.unrecorded",
      "finding.nits",
      "finding.imo",
      "finding.q",
      "prePr.finding.must",
      "prePr.finding.must.traced",
      "prePr.finding.must.guessed",
      "prePr.finding.must.unrecorded",
      "prePr.finding.nits",
      "prePr.finding.imo",
      "prePr.finding.q",
      "prePr.agreement.bothMust",
      "prePr.agreement.preOnlyMust",
      "prePr.agreement.postOnlyMust",
      "prePr.agreement.neitherMust",
    ]);
  });

  test("draws the share of a kind of finding in the total of the findings", () => {
    expect(barOf(qualityDetails(full), "finding.must")).toEqual(
      shareBar(5, 15),
    );
  });

  test("draws the share of a depth in the must findings", () => {
    expect(barOf(qualityDetails(full), "finding.must.traced")).toEqual(
      shareBar(2, 5),
    );
  });

  test("draws a bar without fill for a kind of finding that is 0", () => {
    expect(barOf(qualityDetails(full), "finding.imo")).toEqual(shareBar(0, 15));
  });

  test("draws no bar for the findings of a period without any", () => {
    expect(barOf(qualityDetails(metrics()), "finding.must")).toEqual(
      shareBar(0, 0),
    );
  });

  test("draws the share of an outcome in the handed off findings", () => {
    expect(barOf(qualityDetails(full), "findingOutcome.fixed")).toEqual(
      shareBar(7, 12),
    );
  });

  test("keeps the handed off findings as the base even with findings without a state", () => {
    const m = metrics({
      reviews: reviews({ findingOutcomes: outcomes({ undetermined: 12 }) }),
    });

    expect(barOf(qualityDetails(m), "findingOutcome.fixed")).toEqual(
      shareBar(7, 24),
    );
  });

  test("draws only the track for the outcomes when nothing was handed off", () => {
    expect(barOf(qualityDetails(metrics()), "findingOutcome.fixed")).toEqual(
      shareBar(0, 0),
    );
  });

  test("draws the share of a kind of finding of the pre-PR reviews in their total", () => {
    expect(barOf(qualityDetails(full), "prePr.finding.nits")).toEqual(
      shareBar(4, 10),
    );
  });

  test("draws the share of a cell of the agreement in the pairs", () => {
    expect(barOf(qualityDetails(full), "prePr.agreement.bothMust")).toEqual(
      shareBar(3, 12),
    );
  });

  test("draws only the track for the agreement without pairs", () => {
    expect(
      barOf(qualityDetails(metrics()), "prePr.agreement.bothMust"),
    ).toEqual(shareBar(0, 0));
  });

  test("puts no bar on the count of the findings", () => {
    expect(barOf(qualityDetails(full), "finding.total")).toBeUndefined();
  });

  test("puts no bar on the base of the outcomes", () => {
    expect(barOf(qualityDetails(full), "findingOutcome.base")).toBeUndefined();
  });

  test("puts no bar on the two-part split of the executed and the read-only reviews", () => {
    expect(barOf(qualityDetails(full), "review.executedCount")).toBeUndefined();
  });

  test("puts no bar on the outcomes of the pre-PR reviews", () => {
    expect(barOf(qualityDetails(full), "prePr.reviewed")).toBeUndefined();
  });

  test("puts no bar on a reason of the pre-PR reviews", () => {
    expect(
      barOf(qualityDetails(full), "prePr.failure.budget_cap"),
    ).toBeUndefined();
  });

  test("puts no bar on a ratio of the pre-PR reviews", () => {
    expect(
      barOf(qualityDetails(full), "prePr.finding.withMust"),
    ).toBeUndefined();
  });
});

describe("failureDetails", () => {
  const SINCE = "2026-12-10T03:00:00.000Z";
  const FAILED = metrics({
    stoppedRuns: { numerator: 4, denominator: 9 },
    internalErrors: { count: 10, recording: "partial", since: SINCE },
    unexpectedStops: { count: null, recording: "none", since: SINCE },
    stopReasons: {
      counts: stopReasonCounts({ checks_failed: 3, paused_without_failure: 1 }),
      awaitedInputCount: 2,
    },
    internalErrorGroups: {
      rows: [{ source: "github", kind: "gh_network", count: 8 }],
      others: { kinds: 2, count: 2 },
    },
  });

  function rowsOf(columns: DetailColumns) {
    return columns.map((groups) =>
      groups.flatMap((group) =>
        group.rows.map((one) => [one.label, one.value, one.bar?.percent]),
      ),
    );
  }

  test("splits the failures by reason and the errors by source and kind, with the flow below", () => {
    expect(rowsOf(failureDetails(FAILED, NOW))).toEqual([
      [
        ["検証が通りませんでした", "3件", 75],
        ["失敗せずに一時停止", "1件", 25],
        ["このうち入力待ちになった実行", "2件", undefined],
        ["登録から PR までの時間の中央値", "42分", undefined],
        ["直しの回数の平均", "0.5", undefined],
        ["やり直した回数", "1", undefined],
        ["マージ1件あたりの動いていた時間", "18分", undefined],
      ],
      [
        ["GitHub: gh_network", "8件", 80],
        ["そのほか（2種類）", "2件", 20],
      ],
    ]);
  });

  test("subdues only the row of the folded errors", () => {
    expect(
      failureDetails(FAILED, NOW)
        .flat()
        .flatMap((group) => group.rows)
        .filter((one) => one.subdued === true)
        .map((one) => one.label),
    ).toEqual(["そのほか（2種類）"]);
  });

  test("says there was nothing in a period with a record", () => {
    expect(
      failureDetails(emptyMetrics(), NOW)
        .flat()
        .map((group) => group.emptyText),
    ).toEqual([
      "この期間に作業の失敗か停止はありません。",
      undefined,
      "この期間に内部エラーはありません。",
    ]);
  });

  test("writes dashes for the numbers of the flow that cannot be given", () => {
    expect(pairsOf(failureDetails(emptyMetrics(), NOW), "flow")).toEqual([
      ["登録から PR までの時間の中央値", "—"],
      ["直しの回数の平均", "—"],
      ["やり直した回数", "0"],
      ["マージ1件あたりの動いていた時間", "—"],
    ]);
  });
});
