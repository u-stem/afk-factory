import { describe, expect, test } from "bun:test";

import {
  bucket,
  emptyMetrics,
  metrics,
  metricsBucket,
  prePrReviewMetrics,
  reviewBucket,
} from "@/client/features/stats/lib/metrics.test-support";
import { shareBar } from "@/client/features/stats/lib/share-bar";
import { NO_VALUE } from "@/client/features/stats/lib/stat-format";
import {
  type DetailColumns,
  failureDetails,
  failureTiles,
  pullRequestDetails,
  pullRequestTiles as buildPullRequestTiles,
  reviewDetails,
  reviewTiles as buildReviewTiles,
  tileName,
} from "@/client/features/stats/lib/stats-view";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

// 区切りは、大きな数字の値には関わらない。値の試験は区切りのない並びで行い、小さな推移の試験だけが並びを渡す。
const NO_BUCKETS: MetricsSeries = { by: "day", buckets: [] };

function pullRequestTiles(
  metrics: Metrics,
  series: MetricsSeries = NO_BUCKETS,
) {
  return buildPullRequestTiles(metrics, series);
}

function reviewTiles(metrics: Metrics, series: MetricsSeries = NO_BUCKETS) {
  return buildReviewTiles(metrics, series);
}

function textOf(value: readonly { readonly text: string }[]): string {
  return value.map((part) => part.text).join("");
}

describe("pullRequestTiles", () => {
  test("lists the four headline numbers in order", () => {
    expect(pullRequestTiles(metrics()).map((tile) => tile.label)).toEqual([
      "人の手を入れずにマージ",
      "止まった割合",
      "確認待ちの時間の中央値",
      "マージ1件あたりの費用",
    ]);
  });

  test("shows the untouched merges as a percentage with what was counted", () => {
    const [tile] = pullRequestTiles(metrics());
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "67%",
      "PR 8\u00a0/\u00a012",
    ]);
  });

  test("shows the stopped runs as a percentage when there are enough", () => {
    const tile = pullRequestTiles(metrics())[1];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "7%",
      "実行 1\u00a0/\u00a014",
    ]);
  });

  test("shows a small base as a count and names only what was counted", () => {
    const tile = pullRequestTiles(
      metrics({ stoppedRuns: { numerator: 2, denominator: 3 } }),
    )[1];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "2 / 3",
      "実行",
    ]);
  });

  test("shows the median time in review in hours and minutes", () => {
    const tile = pullRequestTiles(metrics())[2];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "1時間30分",
      undefined,
    ]);
  });

  test("shows the cost per merge with the number of merges", () => {
    const tile = pullRequestTiles(metrics())[3];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "$2.31",
      "マージ10件",
    ]);
  });

  test("shows dashes for a period with nothing in it", () => {
    expect(pullRequestTiles(emptyMetrics()).map((tile) => tile.value)).toEqual([
      NO_VALUE,
      NO_VALUE,
      NO_VALUE,
      NO_VALUE,
    ]);
  });

  test("leaves out the line under every dash", () => {
    expect(pullRequestTiles(emptyMetrics()).map((tile) => tile.detail)).toEqual(
      [undefined, undefined, undefined, undefined],
    );
  });
});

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

describe("reviewTiles", () => {
  test("lists the four headline numbers of the reviews in order", () => {
    expect(reviewTiles(metrics()).map((tile) => tile.label)).toEqual([
      "レビューの回数",
      "レビュー1回あたりの費用",
      "指摘のないレビュー",
      "MUST のあるレビュー",
    ]);
  });

  test("shows the number of reviews as a plain number", () => {
    const tile = reviewTiles(metrics({ reviews: reviews() }))[0];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "14",
      undefined,
    ]);
  });

  test("shows zero reviews as zero, not as a dash", () => {
    const tile = reviewTiles(metrics())[0];
    expect(textOf(tile?.value ?? [])).toBe("0");
  });

  test("shows the cost per review", () => {
    const tile = reviewTiles(metrics({ reviews: reviews() }))[1];
    expect(textOf(tile?.value ?? [])).toBe("$0.50");
  });

  test("shows a dash without a line under it when no review was counted", () => {
    const tile = reviewTiles(metrics())[1];
    expect([tile?.value, tile?.detail]).toEqual([NO_VALUE, undefined]);
  });

  test("shows the reviews without findings as a percentage with the base named", () => {
    const tile = reviewTiles(metrics({ reviews: reviews() }))[2];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "58%",
      "レビュー 7\u00a0/\u00a012",
    ]);
  });

  test("shows the reviews with a MUST as a percentage with the base named", () => {
    const tile = reviewTiles(metrics({ reviews: reviews() }))[3];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "42%",
      "レビュー 5\u00a0/\u00a012",
    ]);
  });

  test("shows a small base as a count and names only what was counted", () => {
    const small = reviews({
      withoutFindings: { numerator: 1, denominator: 3 },
    });
    const tile = reviewTiles(metrics({ reviews: small }))[2];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "1 / 3",
      "レビュー",
    ]);
  });

  test("shows dashes for the ratios of a period with no counted review", () => {
    expect(
      reviewTiles(emptyMetrics())
        .slice(2)
        .map((tile) => [tile.value, tile.detail]),
    ).toEqual([
      [NO_VALUE, undefined],
      [NO_VALUE, undefined],
    ]);
  });
});

describe("pullRequestDetails", () => {
  test("has a left column of the pull requests", () => {
    expect(
      pullRequestDetails(metrics())[0]?.map((group) => group.title),
    ).toEqual(["PR"]);
  });

  test("stacks the groups after the merge and of the flow on the right", () => {
    expect(
      pullRequestDetails(metrics())[1]?.map((group) => group.title),
    ).toEqual(["マージの後", "流れ"]);
  });

  test("lists the counts of pull requests", () => {
    const rows = pullRequestDetails(metrics())[0]?.[0]?.rows.slice(0, 4);
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["PR の件数", "12"],
      ["マージした", "10"],
      ["人がコミットを足さずにマージ", "75%（9 / 12）"],
      ["閉じた", "2"],
    ]);
  });

  test("lists only the close reasons that were used", () => {
    const rows = pullRequestDetails(metrics())[0]?.[0]?.rows.slice(4);
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["閉じた理由: 方針違い", "1"],
      ["閉じた理由: まだ選んでいない", "1"],
    ]);
  });

  test("leaves out the close reasons when nothing was closed", () => {
    const group = pullRequestDetails(
      metrics({ closedCount: 0, mergedCount: 12 }),
    )[0]?.[0];
    expect(group?.rows.length).toBe(4);
  });

  test("writes the ratios of the merges after the merge", () => {
    const rows = pullRequestDetails(metrics())[1]?.[0]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["マージ後の CI が失敗した割合", "0 / 3"],
      ["後から不具合が見つかった割合", "0%（0 / 10）"],
    ]);
  });

  test("writes the flow numbers", () => {
    const rows = pullRequestDetails(metrics())[1]?.[1]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["登録から PR までの時間の中央値", "42分"],
      ["直しの回数の平均", "0.5"],
      ["やり直した回数", "1"],
      ["マージ1件あたりの動いていた時間", "18分"],
    ]);
  });

  test("writes dashes for numbers that cannot be given", () => {
    expect(
      rowsOf(pullRequestDetails(emptyMetrics()))
        .filter((row) => row.value === "—")
        .map((row) => row.id),
    ).toEqual([
      "mergedWithoutHumanCommits",
      "postMergeCiFailures",
      "laterDefects",
      "medianMsToPullRequest",
      "averageFixCount",
      "activeMsPerMerge",
    ]);
  });

  test("gives every row its own id", () => {
    const ids = rowsOf(pullRequestDetails(metrics())).map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("does not repeat a number of the headline tiles", () => {
    // 見出しの数字の値が、行の値に現れないことを、数字ごとに違う値で確かめる。名前では比べない。
    const m = metrics({
      mergedUntouched: { numerator: 22, denominator: 36 },
      stoppedRuns: { numerator: 11, denominator: 48 },
      medianMsInReview: (26 * 60 + 12) * 60_000,
      costUsdPerMerge: 3.87,
    });
    const shown = ["61%", "22 / 36", "23%", "11 / 48", "1日2時間", "$3.87"];
    expect(
      rowsOf(pullRequestDetails(m)).filter((row) =>
        shown.some((text) => row.value.includes(text)),
      ),
    ).toEqual([]);
  });
});

describe("reviewDetails", () => {
  test("has a left column of the reviews, the outcomes of the findings and the pre-PR reviews", () => {
    expect(reviewDetails(metrics())[0]?.map((group) => group.title)).toEqual([
      "レビュー",
      "指摘の結果",
      "PR 前のレビュー",
    ]);
  });

  test("has a right column of the findings, the findings of the pre-PR reviews and the agreement", () => {
    expect(reviewDetails(metrics())[1]?.map((group) => group.title)).toEqual([
      "指摘",
      "PR 前のレビューの指摘",
      "PR 前と PR 後の突き合わせ",
    ]);
  });

  test("writes the splits of the reviews without the numbers of the tiles", () => {
    const rows = reviewDetails(metrics({ reviews: reviews() }))[0]?.[0]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["コードを動かしたレビュー", "2"],
      ["読むだけのレビュー", "12"],
      ["コードを動かしたレビューの費用", "$0.80"],
      ["読むだけのレビューの費用", "$0.30"],
      ["レビュー1回あたりの動いていた時間", "6分"],
    ]);
  });

  test("writes the findings with the base of the ratios first", () => {
    const rows = reviewDetails(metrics({ reviews: reviews() }))[1]?.[0]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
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

  test("shows a base smaller than the number of reviews", () => {
    const m = metrics({ reviews: reviews() });
    expect([
      reviewTiles(m)[0]
        ?.value.map((part) => part.text)
        .join(""),
      reviewDetails(m)[1]?.[0]?.rows[0]?.value,
    ]).toEqual(["14", "12"]);
  });

  test("keeps every row of the reviews when there is none", () => {
    const rows = reviewDetails(metrics())[0]?.[0]?.rows;
    expect(rows?.map((row) => row.value)).toEqual(["0", "0", "—", "—", "—"]);
  });

  test("keeps every row of the findings when there is none", () => {
    const rows = reviewDetails(metrics())[1]?.[0]?.rows;
    expect(rows?.map((row) => row.value)).toEqual([
      "0",
      "0",
      "0",
      "0",
      "0",
      "0",
      "0",
      "0",
      "0",
      "0",
    ]);
  });

  test("gives every row its own id", () => {
    const ids = rowsOf(reviewDetails(metrics())).map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("does not repeat a number of the headline tiles", () => {
    // 見出しの数字の値が、行の値に現れないことを、数字ごとに違う値で確かめる。名前では比べない。
    // 分母(23)は、「指摘を数えたレビュー」の行の値で、見出しの数字の値ではない。
    const m = metrics({
      reviews: reviews({
        count: 4321,
        costUsdPerReview: 7.77,
        withoutFindings: { numerator: 17, denominator: 23 },
        withMust: { numerator: 9, denominator: 23 },
      }),
    });
    const shown = ["4321", "$7.77", "74%", "17 / 23", "39%", "9 / 23"];
    expect(
      rowsOf(reviewDetails(m)).filter((row) =>
        shown.some((text) => row.value.includes(text)),
      ),
    ).toEqual([]);
  });

  test("keeps the base of the ratios as a row", () => {
    const m = metrics({
      reviews: reviews({
        withoutFindings: { numerator: 17, denominator: 23 },
        withMust: { numerator: 9, denominator: 23 },
      }),
    });
    expect(
      rowsOf(reviewDetails(m)).find((row) => row.id === "finding.base")?.value,
    ).toBe("23");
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
  const group = reviewDetails(
    metrics({ reviews: reviews({ findingOutcomes }) }),
  )[0]?.[1];
  return group?.rows ?? [];
}

describe("reviewDetails of the outcomes of the findings", () => {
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
      reviewDetails(metrics())[0]?.[1]?.rows.map((row) => row.value),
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
    costUsdPerReview: 0.75,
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
  return reviewDetails(source)
    .flat()
    .find((group) => group.id === id);
}

function valuesOf(id: string, source?: Metrics) {
  return prePrGroup(id, source)?.rows.map((one) => [one.label, one.value]);
}

describe("reviewDetails of the pre-PR reviews", () => {
  test("writes the outcomes, the reasons that were used and the cost", () => {
    expect(valuesOf("prePrReviews")).toEqual([
      ["PR 前にレビューした", "5"],
      ["PR 前のレビューを終えられなかった", "2"],
      ["終えられなかった理由: レビューの金額の上限", "1"],
      ["終えられなかった理由: 報告が得られない", "1"],
      ["PR 前のレビューを見送った", "1"],
      ["見送った理由: 差分が空", "1"],
      ["PR 前のレビュー1回あたりの費用", "$0.75"],
    ]);
  });

  test("leaves out the reasons that were not used", () => {
    expect(valuesOf("prePrReviews", metrics())).toEqual([
      ["PR 前にレビューした", "0"],
      ["PR 前のレビューを終えられなかった", "0"],
      ["PR 前のレビューを見送った", "0"],
      ["PR 前のレビュー1回あたりの費用", "—"],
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
      reviewDetails(metrics({ reviews: reviews(), prePrReviews: prePr() })),
    ).map((one) => one.id);

    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the small trend of the pull request tiles", () => {
  const days: MetricsSeries = {
    by: "day",
    buckets: [
      bucket("2026-12-11", "2026-12-11", 2, 1),
      bucket("2026-12-12", "2026-12-12", 4, 2),
      bucket("2026-12-13", "2026-12-13", 0, 0),
    ],
  };

  test("draws the untouched merges as mini bars of the finished pull requests", () => {
    expect(pullRequestTiles(metrics(), days)[0]?.sparkline).toEqual({
      form: "bars",
      heights: [50, 100, 0],
    });
  });

  test("draws the stopped runs as mini bars of the runs that started", () => {
    expect(pullRequestTiles(metrics(), days)[1]?.sparkline?.form).toBe("bars");
  });

  test("draws the median time in review as a line", () => {
    expect(pullRequestTiles(metrics(), days)[2]?.sparkline?.form).toBe("line");
  });

  test("draws the cost per merge as a line", () => {
    expect(pullRequestTiles(metrics(), days)[3]?.sparkline?.form).toBe("line");
  });

  test("draws nothing under a tile with fewer than two buckets that have a value", () => {
    const one: MetricsSeries = {
      by: "day",
      buckets: [
        metricsBucket("2026-12-12", "2026-12-12"),
        metricsBucket("2026-12-13", "2026-12-13", { costUsdPerMerge: 1 }),
      ],
    };
    expect(pullRequestTiles(metrics(), one)[3]?.sparkline).toBeUndefined();
  });

  test("keeps the id of each tile as the number that it charts", () => {
    expect(pullRequestTiles(metrics()).map((tile) => tile.id)).toEqual([
      "mergedUntouched",
      "stoppedRuns",
      "medianMsInReview",
      "costUsdPerMerge",
    ]);
  });
});

describe("the small trend of the review tiles", () => {
  const days: MetricsSeries = {
    by: "day",
    buckets: [
      reviewBucket("2026-12-12", "2026-12-12", 3, 1),
      reviewBucket("2026-12-13", "2026-12-13", 6, 2),
    ],
  };

  test("draws the review count as mini bars", () => {
    expect(reviewTiles(metrics(), days)[0]?.sparkline).toEqual({
      form: "bars",
      heights: [50, 100],
    });
  });

  test("draws nothing under the cost per review while no review has a cost", () => {
    expect(reviewTiles(metrics(), days)[1]?.sparkline).toBeUndefined();
  });

  test("draws nothing under the ratios while no finding was counted", () => {
    expect(
      reviewTiles(metrics(), days).map((tile) => tile.sparkline)[2],
    ).toBeUndefined();
  });

  test("keeps the id of each tile as the number that it charts", () => {
    expect(reviewTiles(metrics()).map((tile) => tile.id)).toEqual([
      "reviewCount",
      "costUsdPerReview",
      "withoutFindings",
      "withMust",
    ]);
  });
});

describe("tileName", () => {
  test("joins the label, the value and the small line", () => {
    const tile = pullRequestTiles(metrics())[0];
    expect(tile && tileName(tile)).toBe(
      "人の手を入れずにマージ 67% PR 8\u00a0/\u00a012",
    );
  });

  test("leaves out the small line when there is none", () => {
    const tile = reviewTiles(metrics())[0];
    expect(tile && tileName(tile)).toBe("レビューの回数 0");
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

describe("the share bars of the pull request details", () => {
  test("puts a bar on the close reasons only", () => {
    expect(barIds(pullRequestDetails(metrics()))).toEqual([
      "closeReason.approach",
      "closeReason.unset",
    ]);
  });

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

    expect(barOf(pullRequestDetails(m), "closeReason.approach")).toEqual(
      shareBar(1, 4),
    );
  });

  test("puts no bar on the count of the closed pull requests", () => {
    expect(barOf(pullRequestDetails(metrics()), "closedCount")).toBeUndefined();
  });

  test("puts no bar on the two-part split of the merged and the closed", () => {
    expect(barOf(pullRequestDetails(metrics()), "mergedCount")).toBeUndefined();
  });

  test("puts no bar on the count of the pull requests", () => {
    expect(
      barOf(pullRequestDetails(metrics()), "pullRequestCount"),
    ).toBeUndefined();
  });

  test("puts no bar on a row after the merge", () => {
    expect(
      barOf(pullRequestDetails(metrics()), "postMergeCiFailures"),
    ).toBeUndefined();
  });

  test("puts no bar on a row of the flow", () => {
    expect(
      barOf(pullRequestDetails(metrics()), "medianMsToPullRequest"),
    ).toBeUndefined();
  });
});

describe("the share bars of the review details", () => {
  const full = metrics({
    reviews: reviews({ findingOutcomes: outcomes() }),
    prePrReviews: prePr(),
  });

  test("puts a bar on the four kinds of findings, the outcomes and the agreement", () => {
    expect(barIds(reviewDetails(full))).toEqual([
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
    expect(barOf(reviewDetails(full), "finding.must")).toEqual(shareBar(5, 15));
  });

  test("draws the share of a depth in the must findings", () => {
    expect(barOf(reviewDetails(full), "finding.must.traced")).toEqual(
      shareBar(2, 5),
    );
  });

  test("draws a bar without fill for a kind of finding that is 0", () => {
    expect(barOf(reviewDetails(full), "finding.imo")).toEqual(shareBar(0, 15));
  });

  test("draws no bar for the findings of a period without any", () => {
    expect(barOf(reviewDetails(metrics()), "finding.must")).toEqual(
      shareBar(0, 0),
    );
  });

  test("draws the share of an outcome in the handed off findings", () => {
    expect(barOf(reviewDetails(full), "findingOutcome.fixed")).toEqual(
      shareBar(7, 12),
    );
  });

  test("keeps the handed off findings as the base even with findings without a state", () => {
    const m = metrics({
      reviews: reviews({ findingOutcomes: outcomes({ undetermined: 12 }) }),
    });

    expect(barOf(reviewDetails(m), "findingOutcome.fixed")).toEqual(
      shareBar(7, 24),
    );
  });

  test("draws only the track for the outcomes when nothing was handed off", () => {
    expect(barOf(reviewDetails(metrics()), "findingOutcome.fixed")).toEqual(
      shareBar(0, 0),
    );
  });

  test("draws the share of a kind of finding of the pre-PR reviews in their total", () => {
    expect(barOf(reviewDetails(full), "prePr.finding.nits")).toEqual(
      shareBar(4, 10),
    );
  });

  test("draws the share of a cell of the agreement in the pairs", () => {
    expect(barOf(reviewDetails(full), "prePr.agreement.bothMust")).toEqual(
      shareBar(3, 12),
    );
  });

  test("draws only the track for the agreement without pairs", () => {
    expect(barOf(reviewDetails(metrics()), "prePr.agreement.bothMust")).toEqual(
      shareBar(0, 0),
    );
  });

  test("puts no bar on the count of the findings", () => {
    expect(barOf(reviewDetails(full), "finding.total")).toBeUndefined();
  });

  test("puts no bar on the base of the outcomes", () => {
    expect(barOf(reviewDetails(full), "findingOutcome.base")).toBeUndefined();
  });

  test("puts no bar on the two-part split of the executed and the read-only reviews", () => {
    expect(barOf(reviewDetails(full), "review.executedCount")).toBeUndefined();
  });

  test("puts no bar on the outcomes of the pre-PR reviews", () => {
    expect(barOf(reviewDetails(full), "prePr.reviewed")).toBeUndefined();
  });

  test("puts no bar on a reason of the pre-PR reviews", () => {
    expect(
      barOf(reviewDetails(full), "prePr.failure.budget_cap"),
    ).toBeUndefined();
  });

  test("puts no bar on a ratio of the pre-PR reviews", () => {
    expect(
      barOf(reviewDetails(full), "prePr.finding.withMust"),
    ).toBeUndefined();
  });
});

describe("the failures", () => {
  const NOW = new Date("2026-12-25T03:00:00.000Z");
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

  test("shows three numbers with how much of the period has a record", () => {
    expect(
      failureTiles(FAILED, NO_BUCKETS, NOW).map((tile) => [
        tile.label,
        textOf(tile.value),
        tile.detail,
      ]),
    ).toEqual([
      ["作業の失敗か停止", "4件", undefined],
      ["内部エラー", "10件以上", "12月10日からの記録"],
      ["予期しない停止", "記録なし", undefined],
    ]);
  });

  test("shows a number without a record like one that cannot be given", () => {
    expect(failureTiles(FAILED, NO_BUCKETS, NOW)[2]?.value).toEqual([
      { text: "記録なし", kind: "none" },
    ]);
  });

  test("splits the failures by reason and the errors by source and kind", () => {
    expect(rowsOf(failureDetails(FAILED, NOW))).toEqual([
      [
        ["検証が通りませんでした", "3件", 75],
        ["失敗せずに一時停止", "1件", 25],
        ["このうち入力待ちになった実行", "2件", undefined],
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
      "この期間に内部エラーはありません。",
    ]);
  });
});
