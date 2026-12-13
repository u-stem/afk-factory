import { describe, expect, test } from "bun:test";

import {
  emptyMetrics,
  metrics,
} from "@/client/features/stats/lib/metrics.test-support";
import { NO_VALUE } from "@/client/features/stats/lib/stat-format";
import {
  detailGroups,
  statTiles,
} from "@/client/features/stats/lib/stats-view";
import type { Metrics } from "@/shared/api-types";

function textOf(value: readonly { readonly text: string }[]): string {
  return value.map((part) => part.text).join("");
}

describe("statTiles", () => {
  test("lists the four headline numbers in order", () => {
    expect(statTiles(metrics()).map((tile) => tile.label)).toEqual([
      "人の手を入れずにマージ",
      "止まった割合",
      "確認待ちの時間の中央値",
      "マージ1件あたりの費用",
    ]);
  });

  test("shows the untouched merges as a percentage with what was counted", () => {
    const [tile] = statTiles(metrics());
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "67%",
      "PR 8 / 12",
    ]);
  });

  test("shows the stopped runs as a percentage when there are enough", () => {
    const tile = statTiles(metrics())[1];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "7%",
      "実行 1 / 14",
    ]);
  });

  test("shows a small base as a count and names only what was counted", () => {
    const tile = statTiles(
      metrics({ stoppedRuns: { numerator: 2, denominator: 3 } }),
    )[1];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "2 / 3",
      "実行",
    ]);
  });

  test("shows the median time in review in hours and minutes", () => {
    const tile = statTiles(metrics())[2];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "1時間30分",
      undefined,
    ]);
  });

  test("shows the cost per merge with the number of merges", () => {
    const tile = statTiles(metrics())[3];
    expect([textOf(tile?.value ?? []), tile?.detail]).toEqual([
      "$2.31",
      "マージ 10 件",
    ]);
  });

  test("shows dashes for a period with nothing in it", () => {
    expect(statTiles(emptyMetrics()).map((tile) => tile.value)).toEqual([
      NO_VALUE,
      NO_VALUE,
      NO_VALUE,
      NO_VALUE,
    ]);
  });

  test("leaves out the line under every dash", () => {
    expect(statTiles(emptyMetrics()).map((tile) => tile.detail)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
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
    ...overrides,
  };
}

describe("detailGroups", () => {
  test("has five groups in order", () => {
    expect(detailGroups(metrics()).map((group) => group.title)).toEqual([
      "PR",
      "マージの後",
      "流れ",
      "レビュー",
      "指摘",
    ]);
  });

  test("lists the counts of pull requests", () => {
    const rows = detailGroups(metrics())[0]?.rows.slice(0, 4);
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["PR の件数", "12"],
      ["マージした", "10"],
      ["人がコミットを足さずにマージ", "75%（9 / 12）"],
      ["閉じた", "2"],
    ]);
  });

  test("lists only the close reasons that were used", () => {
    const rows = detailGroups(metrics())[0]?.rows.slice(4);
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["閉じた理由: 方針違い", "1"],
      ["閉じた理由: まだ選んでいない", "1"],
    ]);
  });

  test("leaves out the close reasons when nothing was closed", () => {
    const group = detailGroups(metrics({ closedCount: 0, mergedCount: 12 }))[0];
    expect(group?.rows.length).toBe(4);
  });

  test("writes the ratios of the merges after the merge", () => {
    const rows = detailGroups(metrics())[1]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["マージ後に revert された割合", "10%（1 / 10）"],
      ["マージ後の CI が失敗した割合", "0 / 3"],
      ["後から不具合が見つかった割合", "0%（0 / 10）"],
    ]);
  });

  test("writes the flow numbers", () => {
    const rows = detailGroups(metrics())[2]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["登録から PR までの時間の中央値", "42 分"],
      ["直しの回数の平均", "0.5"],
      ["やり直した回数", "1"],
      ["マージ1件あたりの動いていた時間", "18 分"],
    ]);
  });

  test("writes dashes for numbers that cannot be given", () => {
    const rows = detailGroups(emptyMetrics()).flatMap((group) => group.rows);
    expect(
      rows.filter((row) => row.value === "—").map((row) => row.id),
    ).toEqual([
      "mergedWithoutHumanCommits",
      "revertedMerges",
      "postMergeCiFailures",
      "laterDefects",
      "medianMsToPullRequest",
      "averageFixCount",
      "activeMsPerMerge",
      "review.costUsdPerReview",
      "review.costUsdPerExecutedReview",
      "review.costUsdPerReadOnlyReview",
      "review.activeMsPerReview",
      "finding.withoutFindings",
      "finding.withMust",
    ]);
  });

  test("gives every row its own id", () => {
    const ids = detailGroups(metrics()).flatMap((group) =>
      group.rows.map((row) => row.id),
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("writes the numbers of the reviews", () => {
    const rows = detailGroups(metrics({ reviews: reviews() }))[3]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["レビューの回数", "14"],
      ["コードを動かしたレビュー", "2"],
      ["読むだけのレビュー", "12"],
      ["レビュー1回あたりの費用", "$0.50"],
      ["コードを動かしたレビューの費用", "$0.80"],
      ["読むだけのレビューの費用", "$0.30"],
      ["レビュー1回あたりの動いていた時間", "6 分"],
    ]);
  });

  test("writes the findings with the base of the ratios first", () => {
    const rows = detailGroups(metrics({ reviews: reviews() }))[4]?.rows;
    expect(rows?.map((row) => [row.label, row.value])).toEqual([
      ["指摘を数えたレビュー", "12"],
      ["指摘の件数", "15"],
      ["MUST の指摘", "5"],
      ["IMO の指摘", "0"],
      ["NITS の指摘", "5"],
      ["Q の指摘", "5"],
      ["指摘のないレビューの割合", "58%（7 / 12）"],
      ["MUST のあるレビューの割合", "42%（5 / 12）"],
    ]);
  });

  test("writes the ratios of the findings as counts on a small base", () => {
    const small = reviews({
      withoutFindings: { numerator: 1, denominator: 3 },
      withMust: { numerator: 2, denominator: 3 },
    });
    const rows = detailGroups(metrics({ reviews: small }))[4]?.rows.slice(-2);
    expect(rows?.map((row) => row.value)).toEqual(["1 / 3", "2 / 3"]);
  });

  test("shows a base smaller than the number of reviews", () => {
    const rows = detailGroups(metrics({ reviews: reviews() }));
    expect([rows[3]?.rows[0]?.value, rows[4]?.rows[0]?.value]).toEqual([
      "14",
      "12",
    ]);
  });

  test("keeps every row of the reviews when there is none", () => {
    const rows = detailGroups(metrics())[3]?.rows;
    expect(rows?.map((row) => row.value)).toEqual([
      "0",
      "0",
      "0",
      "—",
      "—",
      "—",
      "—",
    ]);
  });

  test("keeps every row of the findings when there is none", () => {
    const rows = detailGroups(metrics())[4]?.rows;
    expect(rows?.map((row) => row.value)).toEqual([
      "0",
      "0",
      "0",
      "0",
      "0",
      "0",
      "—",
      "—",
    ]);
  });
});
