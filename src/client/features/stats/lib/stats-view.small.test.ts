import { describe, expect, test } from "bun:test";

import {
  emptyMetrics,
  metrics,
} from "@/client/features/stats/lib/metrics.test-support";
import { NO_VALUE } from "@/client/features/stats/lib/stat-format";
import {
  type DetailColumns,
  pullRequestDetails,
  pullRequestTiles,
  reviewDetails,
  reviewTiles,
} from "@/client/features/stats/lib/stats-view";
import type { Metrics } from "@/shared/api-types";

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
      "マージ 10 件",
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
    findingCounts: { must: 5, imo: 0, nits: 5, q: 5 },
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
      ["マージ後に revert された割合", "10%（1 / 10）"],
      ["マージ後の CI が失敗した割合", "0 / 3"],
      ["後から不具合が見つかった割合", "0%（0 / 10）"],
    ]);
  });

  test("writes the flow numbers", () => {
    const rows = pullRequestDetails(metrics())[1]?.[1]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["登録から PR までの時間の中央値", "42 分"],
      ["直しの回数の平均", "0.5"],
      ["やり直した回数", "1"],
      ["マージ1件あたりの動いていた時間", "18 分"],
    ]);
  });

  test("writes dashes for numbers that cannot be given", () => {
    expect(
      rowsOf(pullRequestDetails(emptyMetrics()))
        .filter((row) => row.value === "—")
        .map((row) => row.id),
    ).toEqual([
      "mergedWithoutHumanCommits",
      "revertedMerges",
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
    const shown = ["61%", "22 / 36", "23%", "11 / 48", "1 日 2 時間", "$3.87"];
    expect(
      rowsOf(pullRequestDetails(m)).filter((row) =>
        shown.some((text) => row.value.includes(text)),
      ),
    ).toEqual([]);
  });
});

describe("reviewDetails", () => {
  test("has a left column of the reviews and the outcomes of the findings", () => {
    expect(reviewDetails(metrics())[0]?.map((group) => group.title)).toEqual([
      "レビュー",
      "指摘の結果",
    ]);
  });

  test("has a right column of the findings", () => {
    expect(reviewDetails(metrics())[1]?.map((group) => group.title)).toEqual([
      "指摘",
    ]);
  });

  test("writes the splits of the reviews without the numbers of the tiles", () => {
    const rows = reviewDetails(metrics({ reviews: reviews() }))[0]?.[0]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["コードを動かしたレビュー", "2"],
      ["読むだけのレビュー", "12"],
      ["コードを動かしたレビューの費用", "$0.80"],
      ["読むだけのレビューの費用", "$0.30"],
      ["レビュー1回あたりの動いていた時間", "6 分"],
    ]);
  });

  test("writes the findings with the base of the ratios first", () => {
    const rows = reviewDetails(metrics({ reviews: reviews() }))[1]?.[0]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["指摘を数えたレビュー", "12"],
      ["指摘の件数", "15"],
      ["MUST の指摘", "5"],
      ["IMO の指摘", "0"],
      ["NITS の指摘", "5"],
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
      ["元の項目に渡した指摘", "12"],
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
