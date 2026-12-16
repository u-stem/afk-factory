import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import {
  emptyChangeBreakdown,
  metrics,
  metricsSeries,
  NOW,
  TIME_ZONE,
} from "@/cli/fakes.test-support";
import { createStyle } from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";
import { renderMetrics, renderMetricsSeries } from "@/cli/render/metrics";
import type { Metrics } from "@/shared/api-types";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

const PERIOD = { since: "2026-12-01", until: "2026-12-06" };

// 見出しと値の組。列の空白は数えない。
function pairs(lines: readonly string[]): [string, string][] {
  return lines.map((line) => {
    const [label = "", value = ""] = line
      .split(/ {2,}/)
      .filter((part) => part !== "");
    return [label.trim(), value];
  });
}

// 見出しと値の組の行。表の前の空行より上である。
function pairLines(lines: readonly string[]): string[] {
  return sections(lines)[0] ?? [];
}

// 空行で区切った、出力のまとまり。0番目は見出しと値の組、1番目は指摘の結果の表、2番目からは変更の要約の区分の表。
function sections(lines: readonly string[]): string[][] {
  return lines.reduce<string[][]>(
    (grouped, line) =>
      line === ""
        ? [...grouped, []]
        : [...grouped.slice(0, -1), [...(grouped.at(-1) ?? []), line]],
    [[]],
  );
}

// 指摘の結果の表の行。
function tableLines(lines: readonly string[]): string[] {
  return sections(lines)[1] ?? [];
}

const SIZE_TABLE = 2;
const FLAG_TABLE = 3;
const RISK_TABLE = 4;
const REVIEW_TABLE = 5;

// 区分の表の見出しと値の組。表の値は、右に寄せた列なので、空白で区切って読む。
function cells(line: string | undefined): string[] {
  return (line ?? "").split(/ {2,}/).filter((part) => part !== "");
}

describe("renderMetrics", () => {
  test("lists the numbers with their labels", () => {
    expect(pairs(pairLines(renderMetrics(metrics(), PERIOD, PLAIN)))).toEqual([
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
      ["人の手を入れずにマージ", "33%（1 / 3）"],
      ["人がコミットを足さずにマージ", "67%（2 / 3）"],
      ["マージ後の CI が失敗した割合", "0%（0 / 2）"],
      ["後から不具合が見つかった割合", "33%（1 / 3）"],
      ["直しの回数の平均", "0.5"],
      ["止まった割合", "17%（1 / 6）"],
      ["やり直した回数", "1"],
      ["登録から PR までの時間の中央値", "42 分"],
      ["確認待ちの時間の中央値", "90 分"],
      ["マージ1件あたりの費用", "$2.31"],
      ["マージ1件あたりの動いていた時間", "18 分"],
      ["レビューの回数", "5"],
      ["コードを動かした", "2"],
      ["読むだけ", "3"],
      ["レビュー1回あたりの費用", "$1.50"],
      ["コードを動かした", "$2.25"],
      ["読むだけ", "$0.90"],
      ["レビュー1回あたりの動いていた時間", "6 分"],
      ["指摘の件数", "13"],
      ["MUST", "1"],
      ["IMO", "4"],
      ["NITS", "6"],
      ["Q", "2"],
      ["指摘のないレビューの割合", "25%（1 / 4）"],
      ["MUST のあるレビューの割合", "25%（1 / 4）"],
      ["元の項目に渡した指摘", "8"],
    ]);
  });

  test("indents the parts of the number of pull requests", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(lines.slice(2, 4).map((line) => line.startsWith("  "))).toEqual([
      true,
      true,
    ]);
  });

  test("starts every value at the same display column", () => {
    const lines = pairLines(renderMetrics(metrics(), PERIOD, PLAIN));
    const values = pairs(lines).map(([, value]) => value);
    const starts = lines.map((line, index) =>
      displayWidth(line.slice(0, line.length - (values[index] ?? "").length)),
    );

    expect(new Set(starts).size).toBe(1);
  });

  test("lays out the outcomes of the findings by label as a table", () => {
    expect(tableLines(renderMetrics(metrics(), PERIOD, PLAIN))).toEqual([
      "指摘の印  修正済み  見送り  回答済み  修正に失敗  修正中  状態なし  計",
      "MUST             1       0         0           0       0         0   1",
      "IMO              2       1         0           1       0         0   4",
      "NITS             0       1         1           0       0         0   2",
      "Q                0       0         0           0       1         0   1",
      "計               3       2         1           1       1         0   8",
    ]);
  });

  test("keeps the table in 80 columns", () => {
    const widest = Math.max(
      ...tableLines(renderMetrics(metrics(), PERIOD, PLAIN)).map((line) =>
        displayWidth(line),
      ),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("keeps the table in 80 columns with five-digit counts", () => {
    const big = {
      fixed: 12_345,
      declined: 23_456,
      answered: 34_567,
      failed: 45_678,
      fixing: 56_789,
      undetermined: 67_890,
    };
    const { reviews } = metrics();
    const lines = renderMetrics(
      metrics({
        reviews: {
          ...reviews,
          findingOutcomes: {
            handedOffCount: 240_725,
            counts: big,
            countsByLabel: { must: big, imo: big, nits: big, q: big },
          },
        },
      }),
      PERIOD,
      PLAIN,
    );
    const widest = Math.max(
      ...tableLines(lines).map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("dims the header of the table when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    expect(tableLines(renderMetrics(metrics(), PERIOD, colored))[0]).toContain(
      "\u001b[2m",
    );
  });

  test("leaves out the numbers that only check the count", () => {
    const text = renderMetrics(metrics(), PERIOD, PLAIN).join("\n");

    expect(text).not.toContain("コミットの合計");
  });

  test("leaves out the total of the change requests", () => {
    const text = renderMetrics(metrics(), PERIOD, PLAIN).join("\n");

    expect(text).not.toContain("修正依頼の合計");
  });

  test("puts the main number before the number without human commits", () => {
    const labels = pairs(renderMetrics(metrics(), PERIOD, PLAIN)).map(
      ([label]) => label,
    );

    expect(labels.indexOf("人の手を入れずにマージ")).toBe(
      labels.indexOf("人がコミットを足さずにマージ") - 1,
    );
  });

  test.each([
    [
      "no main ratio",
      { mergedUntouched: { numerator: 0, denominator: 0 } },
      "人の手を入れずにマージ",
    ],
    [
      "no ratio",
      { mergedWithoutHumanCommits: { numerator: 0, denominator: 0 } },
      "人がコミットを足さずにマージ",
    ],
    [
      "no merge with a CI result",
      { postMergeCiFailures: { numerator: 0, denominator: 0 } },
      "マージ後の CI が失敗した割合",
    ],
    [
      "no merge to look for a later defect",
      { laterDefects: { numerator: 0, denominator: 0 } },
      "後から不具合が見つかった割合",
    ],
    ["no average", { averageFixCount: null }, "直しの回数の平均"],
    [
      "no median",
      { medianMsToPullRequest: null },
      "登録から PR までの時間の中央値",
    ],
    ["no review wait", { medianMsInReview: null }, "確認待ちの時間の中央値"],
    ["no cost", { costUsdPerMerge: null }, "マージ1件あたりの費用"],
    [
      "no active time",
      { activeMsPerMerge: null },
      "マージ1件あたりの動いていた時間",
    ],
  ] as const)(
    "shows a dash for a number it cannot give (%s)",
    (_case, missing, label) => {
      const value = pairs(renderMetrics(metrics(missing), PERIOD, PLAIN)).find(
        ([row]) => row === label,
      )?.[1];

      expect(value).toBe("—");
    },
  );

  test.each([
    ["no review", { costUsdPerReview: null }, "レビュー1回あたりの費用", 0],
    [
      "no review that ran the code",
      { costUsdPerExecutedReview: null },
      "コードを動かした",
      1,
    ],
    [
      "no review that only read",
      { costUsdPerReadOnlyReview: null },
      "読むだけ",
      1,
    ],
    [
      "no review for the active time",
      { activeMsPerReview: null },
      "レビュー1回あたりの動いていた時間",
      0,
    ],
    [
      "no review to tell the findings of",
      { withoutFindings: { numerator: 0, denominator: 0 } },
      "指摘のないレビューの割合",
      0,
    ],
    [
      "no review to look for a must in",
      { withMust: { numerator: 0, denominator: 0 } },
      "MUST のあるレビューの割合",
      0,
    ],
  ] as const)(
    "shows a dash for a number of the reviews it cannot give (%s)",
    (_case, missing, label, nth) => {
      const { reviews } = metrics();
      const value = pairs(
        renderMetrics(
          metrics({ reviews: { ...reviews, ...missing } }),
          PERIOD,
          PLAIN,
        ),
      ).filter(([row]) => row === label)[nth]?.[1];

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
    expect(pairs(renderMetrics(metrics(), period, PLAIN))[0]?.[1]).toBe(text);
  });

  test("dims the labels of the top rows when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    expect(renderMetrics(metrics(), PERIOD, colored)[0]).toContain("\u001b[2m");
  });
});

describe("renderMetricsSeries", () => {
  test("lists a week bucket as a table, oldest first", () => {
    expect(renderMetricsSeries(metricsSeries("week"), PLAIN)).toEqual([
      "期間                      PR  マージ  人の手を入れずに  止まった   費用",
      "2026-12-01 〜 2026-12-07   4       3             1 / 3     1 / 6  $2.31",
      "2026-12-08 〜 2026-12-10   0       0             0 / 0     0 / 0      —",
    ]);
  });

  test("names a day bucket by its day", () => {
    const lines = renderMetricsSeries(metricsSeries("day"), PLAIN);

    expect(lines.slice(1).map((line) => line.slice(0, 10))).toEqual([
      "2026-12-01",
      "2026-12-08",
    ]);
  });

  test("dims the header", () => {
    const env: RenderEnv = { ...PLAIN, style: createStyle(true) };

    expect(renderMetricsSeries(metricsSeries(), env)[0]).toContain("\u001b[2m");
  });

  test("aligns every row to the same width", () => {
    const widths = renderMetricsSeries(metricsSeries(), PLAIN).map((line) =>
      displayWidth(line),
    );

    expect(new Set(widths).size).toBe(1);
  });

  // 2桁の件数と「10 / 12」の割合と「$12.34」を持つ、実際に近い数字。
  function busySeries(by: "day" | "week") {
    const busy = metrics({
      pullRequestCount: 12,
      mergedCount: 10,
      mergedUntouched: { numerator: 10, denominator: 12 },
      stoppedRuns: { numerator: 10, denominator: 12 },
      costUsdPerMerge: 12.34,
    });
    return {
      by,
      buckets: [
        { since: "2026-12-01", until: "2026-12-07", metrics: busy },
        { since: "2026-12-08", until: "2026-12-14", metrics: busy },
      ],
    };
  }

  const NARROW: RenderEnv = { ...PLAIN, width: 80 };

  test("fits a week table in 80 columns", () => {
    const widest = Math.max(
      ...renderMetricsSeries(busySeries("week"), NARROW).map((line) =>
        displayWidth(line),
      ),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("fits a day table in 80 columns", () => {
    const widest = Math.max(
      ...renderMetricsSeries(busySeries("day"), NARROW).map((line) =>
        displayWidth(line),
      ),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("writes the whole period of a week in a table of 80 columns", () => {
    const [, first = ""] = renderMetricsSeries(busySeries("week"), NARROW);

    expect(first.startsWith("2026-12-01 〜 2026-12-07  ")).toBe(true);
  });

  test("writes the whole day of a day in a table of 80 columns", () => {
    const [, first = ""] = renderMetricsSeries(busySeries("day"), NARROW);

    expect(first.startsWith("2026-12-01  ")).toBe(true);
  });

  test("lays out a week table of 80 columns", () => {
    expect(renderMetricsSeries(busySeries("week"), NARROW)).toEqual([
      "期間                      PR  マージ  人の手を入れずに  止まった    費用",
      "2026-12-01 〜 2026-12-07  12      10           10 / 12   10 / 12  $12.34",
      "2026-12-08 〜 2026-12-14  12      10           10 / 12   10 / 12  $12.34",
    ]);
  });

  test("never cuts the period when the terminal is narrower than the table", () => {
    const env: RenderEnv = { ...PLAIN, width: 40 };

    const [, first = ""] = renderMetricsSeries(busySeries("week"), env);

    expect(first.startsWith("2026-12-01 〜 2026-12-07  ")).toBe(true);
  });
});

describe("renderMetrics by the change", () => {
  test("lays out the pull requests by the size of the change as a table", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[SIZE_TABLE];

    expect(lines).toEqual([
      "変更の大きさ（PR）  PR  マージ  人の手を入れずに  不具合",
      "50行未満             1       1             1 / 1   0 / 1",
      "50〜199行            1       1             0 / 1   1 / 1",
      "200〜499行           1       0             0 / 1   0 / 0",
      "500行以上            0       0             0 / 0   0 / 0",
      "記録なし             1       1             0 / 0   0 / 1",
    ]);
  });

  test("lays out the pull requests by the flags as a table, with the kinds under the flagged ones", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[FLAG_TABLE];

    expect(lines).toEqual([
      "変更の印（PR）      PR  マージ  人の手を入れずに  不具合",
      "あり                 1       1             0 / 1   1 / 1",
      "・依存               1       1             0 / 1   1 / 1",
      "・マイグレーション   1       1             0 / 1   1 / 1",
      "なし                 1       1             1 / 1   0 / 1",
      "記録なし             1       1             0 / 0   0 / 1",
    ]);
  });

  test("leaves out the kinds without pull requests", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[FLAG_TABLE];

    expect((lines ?? []).filter((line) => line.startsWith("・")).length).toBe(
      2,
    );
  });

  test("keeps the rows of the sizes without pull requests", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[SIZE_TABLE];

    expect(cells(lines?.[4])).toEqual([
      "500行以上",
      "0",
      "0",
      "0 / 0",
      "0 / 0",
    ]);
  });

  test("lays out the pull requests by the risk of the change as a table", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[RISK_TABLE];

    expect(lines).toEqual([
      "危険度（PR）  PR  マージ  人の手を入れずに  不具合",
      "低             1       1             1 / 1   0 / 1",
      "中             1       1             0 / 1   1 / 1",
      "高             1       0             0 / 1   0 / 0",
      "記録なし       1       1             0 / 0   0 / 1",
    ]);
  });

  test("lays out the reviews by the size of the change as a table", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[
      REVIEW_TABLE
    ];

    expect(lines).toEqual([
      "変更の大きさ（レビュー）  回数   費用  指摘/回  MUST あり",
      "50行未満                     2  $0.75      1.5      0 / 2",
      "50〜199行                    1  $1.50      4.0      1 / 1",
      "200〜499行                   0      —        —      0 / 0",
      "500行以上                    1  $3.25      6.0      0 / 1",
      "記録なし                     1  $1.50        —      0 / 0",
    ]);
  });

  test("shows no findings per review for a size whose reviews could not tell them", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[
      REVIEW_TABLE
    ];

    expect(cells(lines?.[5])[3]).toBe("—");
  });

  test.each([
    ["sizes of the pull requests", SIZE_TABLE],
    ["flags of the pull requests", FLAG_TABLE],
    ["risks of the pull requests", RISK_TABLE],
    ["sizes of the reviews", REVIEW_TABLE],
  ])("keeps the table of the %s in 80 columns", (_name, index) => {
    const widest = Math.max(
      ...(sections(renderMetrics(metrics(), PERIOD, PLAIN))[index] ?? []).map(
        (line) => displayWidth(line),
      ),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("keeps the table of the flags in 80 columns with the widest kinds and four-digit counts", () => {
    const base = metrics();
    const group = {
      pullRequestCount: 9999,
      mergedCount: 9999,
      mergedUntouched: { numerator: 9999, denominator: 9999 },
      laterDefects: { numerator: 9999, denominator: 9999 },
      humanChangeRequestTotal: 9999,
    };
    const { byFlagKind } = base.byChange.pullRequests;
    const lines = renderMetrics(
      metrics({
        byChange: {
          ...base.byChange,
          pullRequests: {
            ...base.byChange.pullRequests,
            byFlagKind: {
              ...byFlagKind,
              factory_config: group,
              migrations: group,
              agent_instructions: group,
            },
          },
        },
      }),
      PERIOD,
      PLAIN,
    );
    const widest = Math.max(
      ...(sections(lines)[FLAG_TABLE] ?? []).map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("dims the headers of the tables when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };
    const headers = [SIZE_TABLE, FLAG_TABLE, RISK_TABLE, REVIEW_TABLE].map(
      (index) =>
        sections(renderMetrics(metrics(), PERIOD, colored))[index]?.[0] ?? "",
    );

    expect(headers.every((header) => header.includes("\u001b[2m"))).toBe(true);
  });

  test("keeps every size and group but no kind for a period without pull requests", () => {
    const lines = renderMetrics(
      metrics({ byChange: emptyChangeBreakdown() }),
      PERIOD,
      PLAIN,
    );

    expect([
      sections(lines)[SIZE_TABLE]?.length,
      sections(lines)[FLAG_TABLE]?.length,
      sections(lines)[REVIEW_TABLE]?.length,
    ]).toEqual([6, 4, 6]);
  });
});

const PRE_PR_BLOCK = 6;
const PRE_PR_RESULT_TABLE = 7;
const PRE_PR_AGREEMENT_TABLE = 8;

describe("renderMetrics of the pre-PR reviews", () => {
  test("lists the numbers under the name of the pre-PR reviews", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[
      PRE_PR_BLOCK
    ];

    expect(pairs(lines ?? [])).toEqual([
      ["PR 前のレビュー", ""],
      ["PR 前にレビューした", "5"],
      ["PR 前のレビューを終えられなかった", "2"],
      ["終えられなかった理由: レビューの金額の上限", "1"],
      ["終えられなかった理由: 報告が得られない", "1"],
      ["PR 前のレビューを見送った", "1"],
      ["見送った理由: 差分が空", "1"],
      ["PR 前のレビュー1回あたりの費用", "$0.75"],
      ["PR 前の指摘の件数", "10"],
      ["PR 前の MUST の指摘", "2"],
      ["PR 前の IMO の指摘", "3"],
      ["PR 前の NITS の指摘", "4"],
      ["PR 前の Q の指摘", "1"],
      ["PR 前の指摘のないレビュー", "25%（1 / 4）"],
      ["PR 前の MUST のあるレビュー", "50%（2 / 4）"],
    ]);
  });

  test("leaves out the reasons that have no review", () => {
    const base = metrics().prePrReviews;
    const lines = renderMetrics(
      metrics({
        prePrReviews: {
          ...base,
          failureReasonCounts: {
            ...base.failureReasonCounts,
            budget_cap: 0,
            no_report: 0,
          },
          skipReasonCounts: { empty_diff: 0, budget_short: 0, time_short: 0 },
        },
      }),
      PERIOD,
      PLAIN,
    );

    expect(
      (sections(lines)[PRE_PR_BLOCK] ?? []).filter((line) =>
        line.includes("理由"),
      ),
    ).toEqual([]);
  });

  test("lays out the pull requests by the result of the review as a table", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[
      PRE_PR_RESULT_TABLE
    ];

    expect(lines).toEqual([
      "PR 前のレビューの結果（PR）  PR  マージ  人の手を入れずに  不具合",
      "MUST の指摘あり               1       1             0 / 1   1 / 1",
      "MUST の指摘なし               2       2             2 / 2   0 / 2",
      "レビューなし                  1       0             0 / 1   0 / 0",
    ]);
  });

  test("lays out the must of the two reviews as a table with the totals", () => {
    const lines = sections(renderMetrics(metrics(), PERIOD, PLAIN))[
      PRE_PR_AGREEMENT_TABLE
    ];

    expect(lines).toEqual([
      "PR 前と PR 後のレビュー（PR）  PR 後 MUST あり  PR 後 MUST なし  計",
      "PR 前 MUST あり                              1                0   1",
      "PR 前 MUST なし                              1                1   2",
      "計                                           2                1   3",
    ]);
  });

  test("keeps the table by the result in 80 columns with three-digit counts", () => {
    const big = {
      pullRequestCount: 999,
      mergedCount: 999,
      mergedUntouched: { numerator: 999, denominator: 999 },
      laterDefects: { numerator: 999, denominator: 999 },
      humanChangeRequestTotal: 999,
    };
    const base = metrics().prePrReviews;
    const lines = renderMetrics(
      metrics({
        prePrReviews: {
          ...base,
          byResult: { with_must: big, without_must: big, not_reviewed: big },
        },
      }),
      PERIOD,
      PLAIN,
    );
    const widest = Math.max(
      ...(sections(lines)[PRE_PR_RESULT_TABLE] ?? []).map((line) =>
        displayWidth(line),
      ),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("keeps the table of the two reviews in 80 columns with four-digit counts", () => {
    const base = metrics().prePrReviews;
    const lines = renderMetrics(
      metrics({
        prePrReviews: {
          ...base,
          agreement: {
            pairCount: 9999,
            bothMust: 9999,
            preOnlyMust: 9999,
            postOnlyMust: 9999,
            neitherMust: 9999,
          },
        },
      }),
      PERIOD,
      PLAIN,
    );
    const widest = Math.max(
      ...(sections(lines)[PRE_PR_AGREEMENT_TABLE] ?? []).map((line) =>
        displayWidth(line),
      ),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("dims the heading and the headers when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };
    const heads = [
      PRE_PR_BLOCK,
      PRE_PR_RESULT_TABLE,
      PRE_PR_AGREEMENT_TABLE,
    ].map(
      (index) =>
        sections(renderMetrics(metrics(), PERIOD, colored))[index]?.[0] ?? "",
    );

    expect(heads.every((head) => head.includes("\u001b[2m"))).toBe(true);
  });

  test("keeps every row for a period without pre-PR reviews", () => {
    const none = metrics().prePrReviews;
    const lines = renderMetrics(
      metrics({
        prePrReviews: {
          ...none,
          outcomeCounts: { reviewed: 0, failed: 0, skipped: 0 },
          failureReasonCounts: {
            diff_unreadable: 0,
            budget_cap: 0,
            time_cap: 0,
            run_limit: 0,
            extension_mismatch: 0,
            agent_error: 0,
            no_report: 0,
            unreadable_record: 0,
          },
          skipReasonCounts: { empty_diff: 0, budget_short: 0, time_short: 0 },
          costUsdPerReview: null,
          findingCounts: { must: 0, imo: 0, nits: 0, q: 0 },
          findingTotal: 0,
          withoutFindings: { numerator: 0, denominator: 0 },
          withMust: { numerator: 0, denominator: 0 },
          agreement: {
            pairCount: 0,
            bothMust: 0,
            preOnlyMust: 0,
            postOnlyMust: 0,
            neitherMust: 0,
          },
        },
      }),
      PERIOD,
      PLAIN,
    );

    expect(pairs(sections(lines)[PRE_PR_BLOCK] ?? [])).toEqual([
      ["PR 前のレビュー", ""],
      ["PR 前にレビューした", "0"],
      ["PR 前のレビューを終えられなかった", "0"],
      ["PR 前のレビューを見送った", "0"],
      ["PR 前のレビュー1回あたりの費用", "—"],
      ["PR 前の指摘の件数", "0"],
      ["PR 前の MUST の指摘", "0"],
      ["PR 前の IMO の指摘", "0"],
      ["PR 前の NITS の指摘", "0"],
      ["PR 前の Q の指摘", "0"],
      ["PR 前の指摘のないレビュー", "—"],
      ["PR 前の MUST のあるレビュー", "—"],
    ]);
  });
});

describe("renderMetrics of the model calls", () => {
  // 出力の最後のまとまり(表の見出しの行から、記録が届いた起動の行まで)。
  function modelBlock(overrides: Partial<Metrics["modelCalls"]> = {}) {
    const calls = { ...metrics().modelCalls, ...overrides };
    const lines = renderMetrics(metrics({ modelCalls: calls }), PERIOD, PLAIN);
    return sections(lines).at(-1) ?? [];
  }

  test("gives the table the name of the calls and the four columns", () => {
    expect(modelBlock().slice(0, 2)).toEqual([
      "モデルごとの呼び出し",
      "モデル            呼び出し  失敗   費用",
    ]);
  });

  test("lists a row for each model in the order given", () => {
    expect(modelBlock().slice(2, 5)).toEqual([
      "claude-opus-4-8         12     1  $3.50",
      "claude-haiku-4-5        30     0      —",
      "モデル名なし             2     0  $0.00",
    ]);
  });

  test("puts the models beyond the cap in one last row", () => {
    const others = { models: 12, requests: 40, failures: 2, costUsd: 0.5 };

    expect(modelBlock({ others }).slice(2, 6)).toEqual([
      "claude-opus-4-8         12     1  $3.50",
      "claude-haiku-4-5        30     0      —",
      "モデル名なし             2     0  $0.00",
      "そのほか 12 件          40     2  $0.50",
    ]);
  });

  test("writes no row of others when nothing was folded", () => {
    expect(modelBlock({ others: null }).join("\n")).not.toContain("そのほか");
  });

  test("writes a dash for the cost of the others without a cost", () => {
    const others = { models: 3, requests: 3, failures: 0, costUsd: null };

    expect(modelBlock({ others })[5]).toContain("—");
  });

  test("ends with how many launches delivered records", () => {
    expect(modelBlock().at(-1)).toBe("記録が届いた起動 4 / 5");
  });

  test("cuts a long model name at 40 columns with an ellipsis", () => {
    const models = [
      { model: "m".repeat(60), requests: 1, failures: 0, costUsd: 1 },
    ];

    expect(modelBlock({ models })[2]).toContain(`${"m".repeat(39)}…`);
  });

  test("keeps a long model name on one row", () => {
    const models = [
      { model: "m".repeat(60), requests: 1, failures: 0, costUsd: 1 },
    ];

    expect(modelBlock({ models })).toHaveLength(4);
  });

  test("does not let a control character in a model name break the row", () => {
    const models = [
      { model: "a\nb\u001b[31m", requests: 1, failures: 0, costUsd: 1 },
    ];

    expect(modelBlock({ models })[2]).toContain("a b[31m");
  });

  test("keeps the table in 80 columns with a long name and big numbers", () => {
    const models = [
      {
        model: "m".repeat(60),
        requests: 9_999_999,
        failures: 9_999_999,
        costUsd: 99_999.99,
      },
    ];
    const widest = Math.max(
      ...modelBlock({ models }).map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("says there were no launches instead of a table", () => {
    expect(
      modelBlock({ launches: 0, launchesWithRecords: 0, models: [] }),
    ).toEqual(["モデルごとの呼び出し", "この期間に、起動はありません。"]);
  });

  test("says no records arrived instead of a table", () => {
    expect(
      modelBlock({ launches: 7, launchesWithRecords: 0, models: [] }),
    ).toEqual([
      "モデルごとの呼び出し",
      "この期間の起動 7 件に、記録は届いていません。",
    ]);
  });
});
