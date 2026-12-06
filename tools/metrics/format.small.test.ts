import { describe, expect, test } from "bun:test";

import type { Metrics } from "@/server/domain/metrics";

import { formatMetrics } from "./format";

const MINUTE = 60 * 1000;

const METRICS: Metrics = {
  pullRequestCount: 4,
  mergedCount: 3,
  closedCount: 1,
  closeReasonCounts: {
    intent: 0,
    approach: 1,
    defect: 0,
    too_big: 0,
    other: 0,
    unset: 0,
  },
  mergedWithoutHumanCommits: { numerator: 2, denominator: 3 },
  humanCommitTotal: 1,
  uncountedMergeCount: 1,
  averageFixCount: 0.5,
  stoppedRuns: { numerator: 1, denominator: 6 },
  retryCount: 1,
  medianMsToPullRequest: 42 * MINUTE,
  costUsdPerMerge: 2.314,
  activeMsPerMerge: 18 * MINUTE,
};

const PERIOD = { since: "2026-12-01", until: "2026-12-06" };

// 見出しと値の組。列の空白は数えない。
function pairs(table: string): [string, string][] {
  return table.split("\n").map((line) => {
    const [label = "", value = ""] = line
      .split(/ {2,}/)
      .filter((part) => part !== "");
    return [label.trim(), value];
  });
}

describe("formatMetrics", () => {
  test("lists the numbers with their labels", () => {
    expect(pairs(formatMetrics(METRICS, PERIOD))).toEqual([
      ["期間", "2026-12-01 〜 2026-12-06（JST）"],
      ["PR の件数", "4"],
      ["マージした", "3"],
      ["閉じた", "1"],
      ["閉じた理由: 意図違い", "0"],
      ["閉じた理由: 方針違い", "1"],
      ["閉じた理由: 不具合", "0"],
      ["閉じた理由: 大きすぎる", "0"],
      ["閉じた理由: その他", "0"],
      ["閉じた理由: まだ選んでいない", "0"],
      ["人がコミットを足さずにマージ", "67%（2 / 3）"],
      ["直しの回数の平均", "0.5"],
      ["止まった割合", "17%（1 / 6）"],
      ["やり直した回数", "1"],
      ["登録から PR までの時間の中央値", "42 分"],
      ["マージ1件あたりの費用", "$2.31"],
      ["マージ1件あたりの動いていた時間", "18 分"],
    ]);
  });

  test("starts every value at the same display column", () => {
    const table = formatMetrics(METRICS, PERIOD);
    const values = pairs(table).map(([, value]) => value);
    const starts = table
      .split("\n")
      .map((line, index) =>
        Bun.stringWidth(
          line.slice(0, line.length - (values[index] ?? "").length),
        ),
      );

    expect(new Set(starts).size).toBe(1);
  });

  test.each([
    [
      "no ratio",
      { mergedWithoutHumanCommits: { numerator: 0, denominator: 0 } },
      "人がコミットを足さずにマージ",
    ],
    ["no average", { averageFixCount: null }, "直しの回数の平均"],
    [
      "no median",
      { medianMsToPullRequest: null },
      "登録から PR までの時間の中央値",
    ],
    ["no cost", { costUsdPerMerge: null }, "マージ1件あたりの費用"],
  ] as const)(
    "shows a dash for a number it cannot give (%s)",
    (_case, missing, label) => {
      const value = pairs(
        formatMetrics({ ...METRICS, ...missing }, PERIOD),
      ).find(([row]) => row === label)?.[1];

      expect(value).toBe("—");
    },
  );

  test.each([
    ["no dates", { since: undefined, until: undefined }, "すべて"],
    [
      "only the start",
      { since: "2026-12-01", until: undefined },
      "2026-12-01 〜 今（JST）",
    ],
    [
      "only the end",
      { since: undefined, until: "2026-12-06" },
      "最初 〜 2026-12-06（JST）",
    ],
  ] as const)("names the period (%s)", (_case, period, text) => {
    expect(pairs(formatMetrics(METRICS, period))[0]?.[1]).toBe(text);
  });
});
