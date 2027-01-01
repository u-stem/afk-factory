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
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

const PERIOD = { since: "2026-12-01", until: "2026-12-06" };

// 見出しの行。字下げのない行のうち、1行目の期間を除いたもの。
function headingsOf(lines: readonly string[]): string[] {
  return lines.filter(
    (line, index) => index > 0 && line !== "" && !line.startsWith(" "),
  );
}

// 行から、空行までのまとまり。`start` で始まる行(字下げは除いて比べる)から、次の空行の手前まで。
function blockOf(lines: readonly string[], start: string): string[] {
  const from = lines.findIndex((line) => line.trim().startsWith(start));
  const rest = lines.slice(from);
  const end = rest.indexOf("");
  return end === -1 ? rest : rest.slice(0, end);
}

// 節の見出しの下の行。見出しの行と同じ行から、次の空行の手前まで数え、見出しの行は除く。
function sectionOf(lines: readonly string[], heading: string): string[] {
  const rest = lines.slice(lines.indexOf(heading));
  const end = rest.indexOf("");
  return (end === -1 ? rest : rest.slice(0, end)).slice(1);
}

// 見出しと値の組。列の空白は数えない。割合の補足の前の空白も詰める。
function pairs(lines: readonly string[]): [string, string][] {
  return lines.map((line) => {
    const [label = "", value = ""] = line
      .trim()
      .split(/ {2,}/)
      .filter((part) => part !== "");
    return [label.trim(), value.replace(/(%)\s+（/, "$1（")];
  });
}

// すべての節の、見出しと値の組。
function allPairs(lines: readonly string[]): [string, string][] {
  return pairs(
    ["PR", "マージの後", "流れ", "レビュー", "PR 前のレビュー"].flatMap(
      (heading) => sectionOf(lines, heading),
    ),
  );
}

// 区分の表の見出しと値の組。表の値は、右に寄せた列なので、空白で区切って読む。
function cells(line: string | undefined): string[] {
  return (line ?? "").split(/ {2,}/).filter((part) => part !== "");
}

describe("renderMetrics", () => {
  test("names the period on the first line", () => {
    expect(renderMetrics(metrics(), PERIOD, PLAIN)[0]).toBe(
      "期間  2026-12-01 〜 2026-12-06（JST）",
    );
  });

  test("divides the numbers into sections with a heading each", () => {
    expect(headingsOf(renderMetrics(metrics(), PERIOD, PLAIN))).toEqual([
      "PR",
      "マージの後",
      "失敗",
      "流れ",
      "費用",
      "レビュー",
      "変更",
      "PR 前のレビュー",
      "観点",
      "差し戻し",
      "モデルごとの呼び出し",
    ]);
  });

  test("puts an empty line between the sections", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(
      headingsOf(lines).every(
        (heading) => lines[lines.indexOf(heading) - 1] === "",
      ),
    ).toBe(true);
  });

  test("lists the numbers of the pull requests", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(pairs(sectionOf(lines, "PR"))).toEqual([
      ["PR の件数", "4"],
      ["マージした", "3"],
      ["閉じた", "1"],
      ["閉じた理由: 方針違い", "1"],
      ["人の手を入れずにマージ", "33%（1 / 3）"],
      ["人がコミットを追加せずにマージ", "67%（2 / 3）"],
      ["止まった割合", "17%（1 / 6）"],
      ["確認待ちの時間の中央値", "90分"],
      ["マージ1件あたりの費用", "$2.31"],
    ]);
  });

  test("lists the numbers after the merge", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(pairs(sectionOf(lines, "マージの後"))).toEqual([
      ["マージ後の CI が失敗した割合", "0%（0 / 2）"],
      ["後から不具合が見つかった割合", "33%（1 / 3）"],
    ]);
  });

  test("lists the numbers of the flow", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(pairs(sectionOf(lines, "流れ"))).toEqual([
      ["登録から PR までの時間の中央値", "42分"],
      ["直しの回数の平均", "0.5"],
      ["やり直した回数", "1"],
      ["マージ1件あたりの動いていた時間", "18分"],
    ]);
  });

  test("separates the thousands of the total cost like the screen", () => {
    const spent = metrics({
      spending: {
        totalUsd: 2273.19,
        byWork: {
          implementation: 2273.19,
          review: 0,
          investigation: 0,
          audit: 0,
        },
      },
    });

    expect(
      pairs(sectionOf(renderMetrics(spent, PERIOD, PLAIN), "費用"))[0],
    ).toEqual(["費用の合計", "$2,273.19"]);
  });

  test("lists the total cost and its parts by the kind of work", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(pairs(sectionOf(lines, "費用"))).toEqual([
      ["費用の合計", "$21.50"],
      ["実装", "$12.00"],
      ["レビュー", "$7.50"],
      ["調査", "$0.00"],
      ["監査", "$2.00"],
    ]);
  });

  test("says that an old server cannot give the total cost", () => {
    const old = metrics();
    Reflect.deleteProperty(old, "spending");
    const lines = renderMetrics(old, PERIOD, PLAIN);

    expect(sectionOf(lines, "費用")).toEqual([
      "  サーバーが古いバージョンのため、表示できません。サーバーを再起動してください。",
    ]);
  });

  test("lists the numbers of the reviews", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(pairs(sectionOf(lines, "レビュー"))).toEqual([
      ["レビューの回数", "5"],
      ["コードを動かした", "2"],
      ["読むだけ", "3"],
      ["レビュー1回あたりの費用", "$1.50"],
      ["コードを動かした", "$2.25"],
      ["読むだけ", "$0.90"],
      ["レビュー1回あたりの動いていた時間", "6分"],
      ["指摘の件数", "13"],
      ["MUST", "1"],
      ["MUST（再現した）", "0"],
      ["MUST（道筋を示した）", "1"],
      ["MUST（推測）", "0"],
      ["MUST（深さの記録なし）", "0"],
      ["NITS", "6"],
      ["IMO", "4"],
      ["Q", "2"],
      ["指摘のないレビューの割合", "25%（1 / 4）"],
      ["MUST のあるレビューの割合", "25%（1 / 4）"],
      ["元のタスクに渡した指摘", "8"],
    ]);
  });

  test("indents a row under its heading, and a part of a number deeper", () => {
    const lines = sectionOf(renderMetrics(metrics(), PERIOD, PLAIN), "PR");

    expect(lines.slice(0, 3).map((line) => line.search(/\S/))).toEqual([
      2, 4, 4,
    ]);
  });

  test("leaves out the reasons for closing that no pull request has", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(
      sectionOf(lines, "PR").filter((line) => line.includes("閉じた理由")),
    ).toHaveLength(1);
  });

  test("keeps the reason for closing that was not chosen", () => {
    const base = metrics();
    const lines = renderMetrics(
      metrics({
        closeReasonCounts: { ...base.closeReasonCounts, unset: 2 },
      }),
      PERIOD,
      PLAIN,
    );

    expect(
      pairs(sectionOf(lines, "PR")).find(([label]) =>
        label.includes("まだ選んでいない"),
      ),
    ).toEqual(["閉じた理由: まだ選んでいない", "2"]);
  });

  test.each(["PR", "マージの後", "流れ", "レビュー", "PR 前のレビュー"])(
    "ends every number of the section %s at the same display column",
    (heading) => {
      const rows = sectionOf(renderMetrics(metrics(), PERIOD, PLAIN), heading);
      const ends = rows.map((line) =>
        displayWidth(line.replace(/\s*（.*）$/, "").replace(/(%|分)\s*$/, "")),
      );

      expect(new Set(ends).size).toBe(1);
    },
  );

  test("lays out the outcomes of the findings by label as a table", () => {
    expect(
      blockOf(renderMetrics(metrics(), PERIOD, PLAIN), "指摘の印"),
    ).toEqual([
      "  指摘の印  修正済み  見送り  回答済み  修正に失敗  修正中  状態なし  計",
      "  MUST             1       0         0           0       0         0   1",
      "  NITS             0       1         1           0       0         0   2",
      "  IMO              2       1         0           1       0         0   4",
      "  Q                0       0         0           0       1         0   1",
      "  計               3       2         1           1       1         0   8",
    ]);
  });

  test("keeps the table in 80 columns", () => {
    const widest = Math.max(
      ...blockOf(renderMetrics(metrics(), PERIOD, PLAIN), "指摘の印").map(
        (line) => displayWidth(line),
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
            countsByLabel: { must: big, nits: big, imo: big, q: big },
          },
        },
      }),
      PERIOD,
      PLAIN,
    );
    const widest = Math.max(
      ...blockOf(lines, "指摘の印").map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("dims the header of the table when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    expect(
      blockOf(
        renderMetrics(metrics(), PERIOD, colored),
        "\u001b[2m指摘の印",
      )[0],
    ).toContain("\u001b[2m");
  });

  test("dims a row of a table whose numbers are all zero", () => {
    const colored = { ...PLAIN, style: createStyle(true) };
    const { reviews } = metrics();
    const none = {
      fixed: 0,
      declined: 0,
      answered: 0,
      failed: 0,
      fixing: 0,
      undetermined: 0,
    };

    const lines = renderMetrics(
      metrics({
        reviews: {
          ...reviews,
          findingOutcomes: {
            ...reviews.findingOutcomes,
            countsByLabel: {
              ...reviews.findingOutcomes.countsByLabel,
              must: none,
            },
          },
        },
      }),
      PERIOD,
      colored,
    );

    expect(
      lines.find((line) => line.startsWith("  \u001b[2mMUST\u001b[22m")),
    ).toBe(
      "  \u001b[2mMUST\u001b[22m             \u001b[2m0\u001b[22m       \u001b[2m0\u001b[22m         \u001b[2m0\u001b[22m           \u001b[2m0\u001b[22m       \u001b[2m0\u001b[22m         \u001b[2m0\u001b[22m   \u001b[2m0\u001b[22m",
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
    const labels = pairs(
      sectionOf(renderMetrics(metrics(), PERIOD, PLAIN), "PR"),
    ).map(([label]) => label);

    expect(labels.indexOf("人の手を入れずにマージ")).toBe(
      labels.indexOf("人がコミットを追加せずにマージ") - 1,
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
      "人がコミットを追加せずにマージ",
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
      const value = allPairs(
        renderMetrics(metrics(missing), PERIOD, PLAIN),
      ).find(([row]) => row === label)?.[1];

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
      const value = allPairs(
        renderMetrics(
          metrics({ reviews: { ...reviews, ...missing } }),
          PERIOD,
          PLAIN,
        ),
      ).filter(([row]) => row === label)[nth]?.[1];

      expect(value).toBe("—");
    },
  );

  test("dims a dash when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    const lines = renderMetrics(
      metrics({ costUsdPerMerge: null }),
      PERIOD,
      colored,
    );

    expect(lines.some((line) => line.endsWith("\u001b[2m—\u001b[22m"))).toBe(
      true,
    );
  });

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
    expect(renderMetrics(metrics(), period, PLAIN)[0]).toBe(`期間  ${text}`);
  });

  test("dims the labels of the rows when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    expect(
      sectionOf(
        renderMetrics(metrics(), PERIOD, colored),
        "\u001b[1mPR\u001b[22m",
      )[0],
    ).toContain("\u001b[2mPR の件数\u001b[22m");
  });

  test("makes the heading of a section bold when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    expect(renderMetrics(metrics(), PERIOD, colored)).toContain(
      "\u001b[1mPR\u001b[22m",
    );
  });

  test("dims the detail of a ratio when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    expect(
      renderMetrics(metrics(), PERIOD, colored).some((line) =>
        line.endsWith("\u001b[2m（1 / 3）\u001b[22m"),
      ),
    ).toBe(true);
  });
});

describe("renderMetricsSeries", () => {
  test("lists a week bucket as a table, oldest first", () => {
    expect(renderMetricsSeries(metricsSeries("week"), PLAIN)).toEqual([
      "期間                      PR  マージ  人の手を入れずに  止まった   費用",
      "2026-12-01 〜 2026-12-07   4       3             1 / 3     1 / 6  $2.31",
      "2026-12-08 〜 2026-12-10   0       0             0 / 0     0 / 0      —",
      "",
      "期間                      作業の失敗か停止  内部エラー  予期しない停止",
      "2026-12-01 〜 2026-12-07               1件         0件             0件",
      "2026-12-08 〜 2026-12-10               0件         0件             0件",
    ]);
  });

  test("names a day bucket by its day", () => {
    const lines = renderMetricsSeries(metricsSeries("day"), PLAIN);

    expect(
      [lines.slice(1, 3), lines.slice(5)].map((rows) =>
        rows.map((line) => line.slice(0, 10)),
      ),
    ).toEqual([
      ["2026-12-01", "2026-12-08"],
      ["2026-12-01", "2026-12-08"],
    ]);
  });

  test("dims the header", () => {
    const env: RenderEnv = { ...PLAIN, style: createStyle(true) };

    expect(renderMetricsSeries(metricsSeries(), env)[0]).toContain("\u001b[2m");
  });

  test("aligns every row of a table to the same width", () => {
    const lines = renderMetricsSeries(metricsSeries(), PLAIN);
    const widthsOf = (rows: readonly string[]) =>
      new Set(rows.map((line) => displayWidth(line))).size;

    expect([widthsOf(lines.slice(0, 3)), widthsOf(lines.slice(4))]).toEqual([
      1, 1,
    ]);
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
    expect(renderMetricsSeries(busySeries("week"), NARROW).slice(0, 3)).toEqual(
      [
        "期間                      PR  マージ  人の手を入れずに  止まった    費用",
        "2026-12-01 〜 2026-12-07  12      10           10 / 12   10 / 12  $12.34",
        "2026-12-08 〜 2026-12-14  12      10           10 / 12   10 / 12  $12.34",
      ],
    );
  });

  test("never cuts the period when the terminal is narrower than the table", () => {
    const env: RenderEnv = { ...PLAIN, width: 40 };

    const [, first = ""] = renderMetricsSeries(busySeries("week"), env);

    expect(first.startsWith("2026-12-01 〜 2026-12-07  ")).toBe(true);
  });
});

const SIZE_TITLE = "変更の大きさ（PR）";
const FLAG_TITLE = "注意が必要な変更（PR）";
const REVIEW_SIZE_TITLE = "変更の大きさ（レビュー）";
const RESULT_TITLE = "PR 前のレビューの結果（PR）";
const AGREEMENT_TITLE = "PR 前と PR 後のレビュー（PR）";

describe("renderMetrics by the change", () => {
  test("lays out the pull requests by the size of the change as a table", () => {
    const lines = blockOf(renderMetrics(metrics(), PERIOD, PLAIN), SIZE_TITLE);

    expect(lines).toEqual([
      "  変更の大きさ（PR）  PR  マージ  人の手を入れずに  不具合",
      "  50行未満             1       1             1 / 1   0 / 1",
      "  50〜199行            1       1             0 / 1   1 / 1",
      "  200〜499行           1       0             0 / 1   0 / 0",
      "  500行以上            0       0             0 / 0   0 / 0",
      "  記録なし             1       1             0 / 0   0 / 1",
    ]);
  });

  test("lays out the pull requests by the flags as a table, with the kinds under the flagged ones", () => {
    const lines = blockOf(renderMetrics(metrics(), PERIOD, PLAIN), FLAG_TITLE);

    expect(lines).toEqual([
      "  注意が必要な変更（PR）  PR  マージ  人の手を入れずに  不具合",
      "  あり                     1       1             0 / 1   1 / 1",
      "  ・依存                   1       1             0 / 1   1 / 1",
      "  ・マイグレーション       1       1             0 / 1   1 / 1",
      "  なし                     1       1             1 / 1   0 / 1",
      "  記録なし                 1       1             0 / 0   0 / 1",
    ]);
  });

  test("leaves out the kinds without pull requests", () => {
    const lines = blockOf(renderMetrics(metrics(), PERIOD, PLAIN), FLAG_TITLE);

    expect(lines.filter((line) => line.trim().startsWith("・")).length).toBe(2);
  });

  test("keeps the rows of the sizes without pull requests", () => {
    const lines = blockOf(renderMetrics(metrics(), PERIOD, PLAIN), SIZE_TITLE);

    expect(cells(lines[4])).toEqual(["500行以上", "0", "0", "0 / 0", "0 / 0"]);
  });

  test("lays out the reviews by the size of the change as a table", () => {
    const lines = blockOf(
      renderMetrics(metrics(), PERIOD, PLAIN),
      REVIEW_SIZE_TITLE,
    );

    expect(lines).toEqual([
      "  変更の大きさ（レビュー）  回数   費用  指摘/回  MUST あり",
      "  50行未満                     2  $0.75      1.5      0 / 2",
      "  50〜199行                    1  $1.50      4.0      1 / 1",
      "  200〜499行                   0      —        —      0 / 0",
      "  500行以上                    1  $3.25      6.0      0 / 1",
      "  記録なし                     1  $1.50        —      0 / 0",
    ]);
  });

  test("shows no findings per review for a size whose reviews could not tell them", () => {
    const lines = blockOf(
      renderMetrics(metrics(), PERIOD, PLAIN),
      REVIEW_SIZE_TITLE,
    );

    expect(cells(lines[5])[3]).toBe("—");
  });

  test.each([
    ["sizes of the pull requests", SIZE_TITLE],
    ["flags of the pull requests", FLAG_TITLE],
    ["sizes of the reviews", REVIEW_SIZE_TITLE],
  ])("keeps the table of the %s in 80 columns", (_name, title) => {
    const widest = Math.max(
      ...blockOf(renderMetrics(metrics(), PERIOD, PLAIN), title).map((line) =>
        displayWidth(line),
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
      ...blockOf(lines, FLAG_TITLE).map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("dims the headers of the tables when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };
    const lines = renderMetrics(metrics(), PERIOD, colored);
    const headers = [SIZE_TITLE, FLAG_TITLE, REVIEW_SIZE_TITLE].map(
      (title) => blockOf(lines, `\u001b[2m${title}`)[0] ?? "",
    );

    expect(headers.every((header) => header.includes("\u001b[2m"))).toBe(true);
  });

  test("dims a row without any pull request, and keeps it", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    const lines = blockOf(
      renderMetrics(metrics(), PERIOD, colored),
      `\u001b[2m${SIZE_TITLE}`,
    );

    expect(lines[4]).toBe(
      "  \u001b[2m500行以上\u001b[22m            \u001b[2m0\u001b[22m       \u001b[2m0\u001b[22m             \u001b[2m0 / 0\u001b[22m   \u001b[2m0 / 0\u001b[22m",
    );
  });

  test("does not dim a row that has a pull request", () => {
    const colored = { ...PLAIN, style: createStyle(true) };

    const lines = blockOf(
      renderMetrics(metrics(), PERIOD, colored),
      `\u001b[2m${SIZE_TITLE}`,
    );

    expect(lines[1]).toBe(
      "  50行未満             1       1             1 / 1   0 / 1",
    );
  });

  test("keeps every size and group but no kind for a period without pull requests", () => {
    const lines = renderMetrics(
      metrics({ byChange: emptyChangeBreakdown() }),
      PERIOD,
      PLAIN,
    );

    expect([
      blockOf(lines, SIZE_TITLE).length,
      blockOf(lines, FLAG_TITLE).length,
      blockOf(lines, REVIEW_SIZE_TITLE).length,
    ]).toEqual([6, 4, 6]);
  });
});

describe("renderMetrics of the pre-PR reviews", () => {
  test("lists the numbers under the name of the pre-PR reviews", () => {
    const lines = sectionOf(
      renderMetrics(metrics(), PERIOD, PLAIN),
      "PR 前のレビュー",
    );

    expect(pairs(lines)).toEqual([
      ["PR 前にレビューした", "5"],
      ["PR 前のレビューを終えられなかった", "2"],
      ["終えられなかった理由: レビューの金額の上限", "1"],
      ["終えられなかった理由: 報告が得られない", "1"],
      ["PR 前のレビューを見送った", "1"],
      ["見送った理由: 差分が空", "1"],
      ["PR 前のレビュー1回あたりの費用", "$0.75"],
      ["PR 前の指摘の件数", "10"],
      ["PR 前の MUST の指摘", "2"],
      ["PR 前の MUST（道筋を示した）の指摘", "1"],
      ["PR 前の MUST（推測）の指摘", "1"],
      ["PR 前の MUST（深さの記録なし）の指摘", "0"],
      ["PR 前の NITS の指摘", "4"],
      ["PR 前の IMO の指摘", "3"],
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
      sectionOf(lines, "PR 前のレビュー").filter((line) =>
        line.includes("理由"),
      ),
    ).toEqual([]);
  });

  test("lays out the pull requests by the result of the review as a table", () => {
    const lines = blockOf(
      renderMetrics(metrics(), PERIOD, PLAIN),
      RESULT_TITLE,
    );

    expect(lines).toEqual([
      "  PR 前のレビューの結果（PR）  PR  マージ  人の手を入れずに  不具合",
      "  MUST の指摘あり               1       1             0 / 1   1 / 1",
      "  MUST の指摘なし               2       2             2 / 2   0 / 2",
      "  レビューなし                  1       0             0 / 1   0 / 0",
    ]);
  });

  test("lays out the must of the two reviews as a table with the totals", () => {
    const lines = blockOf(
      renderMetrics(metrics(), PERIOD, PLAIN),
      AGREEMENT_TITLE,
    );

    expect(lines).toEqual([
      "  PR 前と PR 後のレビュー（PR）  PR 後 MUST あり  PR 後 MUST なし  計",
      "  PR 前 MUST あり                              1                0   1",
      "  PR 前 MUST なし                              1                1   2",
      "  計                                           2                1   3",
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
      ...blockOf(lines, RESULT_TITLE).map((line) => displayWidth(line)),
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
      ...blockOf(lines, AGREEMENT_TITLE).map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("dims the headers of the tables when colors are on", () => {
    const colored = { ...PLAIN, style: createStyle(true) };
    const lines = renderMetrics(metrics(), PERIOD, colored);
    const heads = [RESULT_TITLE, AGREEMENT_TITLE].map(
      (title) => blockOf(lines, `\u001b[2m${title}`)[0] ?? "",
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
            run_budget: 0,
            run_time: 0,
            run_limit: 0,
            extension_mismatch: 0,
            agent_error: 0,
            no_report: 0,
            unreadable_record: 0,
          },
          skipReasonCounts: { empty_diff: 0, budget_short: 0, time_short: 0 },
          costUsdPerReview: null,
          findingCounts: { must: 0, nits: 0, imo: 0, q: 0 },
          mustDepthCounts: {
            reproduced: 0,
            traced: 0,
            guessed: 0,
            unrecorded: 0,
          },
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

    expect(pairs(sectionOf(lines, "PR 前のレビュー"))).toEqual([
      ["PR 前にレビューした", "0"],
      ["PR 前のレビューを終えられなかった", "0"],
      ["PR 前のレビューを見送った", "0"],
      ["PR 前のレビュー1回あたりの費用", "—"],
      ["PR 前の指摘の件数", "0"],
      ["PR 前の MUST の指摘", "0"],
      ["PR 前の MUST（道筋を示した）の指摘", "0"],
      ["PR 前の MUST（推測）の指摘", "0"],
      ["PR 前の MUST（深さの記録なし）の指摘", "0"],
      ["PR 前の NITS の指摘", "0"],
      ["PR 前の IMO の指摘", "0"],
      ["PR 前の Q の指摘", "0"],
      ["PR 前の指摘のないレビュー", "—"],
      ["PR 前の MUST のあるレビュー", "—"],
    ]);
  });
});

describe("renderMetrics of the model calls", () => {
  // 出力の最後のまとまり(見出しの次の行から、記録が届いた起動の行まで)。字下げは除く。
  function modelBlock({
    rows,
    others,
    ...counts
  }: Partial<
    Pick<Metrics["modelCalls"], "launches" | "launchesWithRecords"> &
      Metrics["modelCalls"]["byEffort"]
  > = {}) {
    const base = metrics().modelCalls;
    const calls = {
      ...base,
      ...counts,
      byEffort: {
        rows: rows ?? base.byEffort.rows,
        others: others ?? null,
      },
    };
    const lines = renderMetrics(metrics({ modelCalls: calls }), PERIOD, PLAIN);
    return lines
      .slice(lines.indexOf("モデルごとの呼び出し"))
      .map((line) => line.trimStart());
  }

  test("gives the table the name of the calls and the five columns", () => {
    expect(modelBlock().slice(0, 2)).toEqual([
      "モデルごとの呼び出し",
      "モデル            effort    呼び出し  失敗   費用",
    ]);
  });

  test("lists a row for each pair of a model and an effort in the order given", () => {
    expect(modelBlock().slice(2, 6)).toEqual([
      "claude-opus-4-8   high             8     0  $2.50",
      "claude-opus-4-8   記録なし         4     1  $1.00",
      "claude-haiku-4-5  medium          30     0      —",
      "モデル名なし      記録なし         2     0  $0.00",
    ]);
  });

  test("puts the pairs beyond the cap in one last row", () => {
    const others = { groups: 12, requests: 40, failures: 2, costUsd: 0.5 };

    expect(modelBlock({ others }).slice(2, 7)).toEqual([
      "claude-opus-4-8   high             8     0  $2.50",
      "claude-opus-4-8   記録なし         4     1  $1.00",
      "claude-haiku-4-5  medium          30     0      —",
      "モデル名なし      記録なし         2     0  $0.00",
      "その他12件        —               40     2  $0.50",
    ]);
  });

  test("writes no row of others when nothing was folded", () => {
    expect(modelBlock({ others: null }).join("\n")).not.toContain("その他");
  });

  test("writes a dash for the cost of the others without a cost", () => {
    const others = { groups: 3, requests: 3, failures: 0, costUsd: null };

    expect(modelBlock({ others })[6]).toMatch(/3     0      —$/);
  });

  // `byEffort` の欄を持たない古いサーバーの応答。
  test("asks for a restart in place of the table for the answer of a server without the pairs", () => {
    const old = metrics();
    Reflect.deleteProperty(old.modelCalls, "byEffort");

    const lines = renderMetrics(old, PERIOD, PLAIN);
    const title = lines.indexOf("モデルごとの呼び出し");

    expect(lines.slice(title + 1)).toEqual([
      "  サーバーが古いバージョンのため、表示できません。サーバーを再起動してください。",
    ]);
    // ほかの節は、今のサーバーの応答と同じに出る。
    expect(lines.slice(0, title)).toEqual(
      renderMetrics(metrics(), PERIOD, PLAIN).slice(0, title),
    );
  });

  test("ends with how many launches delivered records", () => {
    expect(modelBlock().at(-1)).toBe("記録が届いた起動 4 / 5");
  });

  test("cuts a long model name at 35 columns with an ellipsis", () => {
    const rows = [
      {
        model: "m".repeat(60),
        effort: "high",
        requests: 1,
        failures: 0,
        costUsd: 1,
      },
    ];

    expect(modelBlock({ rows })[2]).toContain(`${"m".repeat(34)}…`);
  });

  test("cuts a long effort at 10 columns with an ellipsis", () => {
    const rows = [
      {
        model: "a",
        effort: "e".repeat(60),
        requests: 1,
        failures: 0,
        costUsd: 1,
      },
    ];

    expect(modelBlock({ rows })[2]).toContain(` ${"e".repeat(9)}… `);
  });

  test("does not let a control character in an effort break the row", () => {
    const rows = [
      {
        model: "a",
        effort: "b\nc\u001b[31m",
        requests: 1,
        failures: 0,
        costUsd: 1,
      },
    ];

    expect(modelBlock({ rows })[2]).toContain("b c[31m");
  });

  test("keeps a long model name on one row", () => {
    const rows = [
      {
        model: "m".repeat(60),
        effort: "high",
        requests: 1,
        failures: 0,
        costUsd: 1,
      },
    ];

    expect(modelBlock({ rows })).toHaveLength(4);
  });

  test("does not let a control character in a model name break the row", () => {
    const rows = [
      {
        model: "a\nb\u001b[31m",
        effort: "high",
        requests: 1,
        failures: 0,
        costUsd: 1,
      },
    ];

    expect(modelBlock({ rows })[2]).toContain("a b[31m");
  });

  test("keeps the table in 80 columns with a long name and big numbers", () => {
    const rows = [
      {
        model: "m".repeat(60),
        effort: "e".repeat(60),
        requests: 9_999_999,
        failures: 9_999_999,
        costUsd: 99_999.99,
      },
    ];
    const lines = renderMetrics(
      metrics({
        modelCalls: {
          ...metrics().modelCalls,
          byEffort: { rows, others: null },
        },
      }),
      PERIOD,
      PLAIN,
    );
    const widest = Math.max(
      ...lines
        .slice(lines.indexOf("モデルごとの呼び出し"))
        .map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  test("says there were no launches instead of a table", () => {
    expect(
      modelBlock({ launches: 0, launchesWithRecords: 0, rows: [] }),
    ).toEqual(["モデルごとの呼び出し", "この期間に、起動はありません。"]);
  });

  test("says no records arrived instead of a table", () => {
    expect(
      modelBlock({ launches: 7, launchesWithRecords: 0, rows: [] }),
    ).toEqual([
      "モデルごとの呼び出し",
      "この期間の起動7件に、記録は届いていません。",
    ]);
  });

  test("dims a model row whose numbers are all zero", () => {
    const colored = { ...PLAIN, style: createStyle(true) };
    const rows = [
      {
        model: "idle",
        effort: "high",
        requests: 0,
        failures: 0,
        costUsd: null,
      },
    ];

    const lines = renderMetrics(
      metrics({
        modelCalls: {
          ...metrics().modelCalls,
          byEffort: { rows, others: null },
        },
      }),
      PERIOD,
      colored,
    );

    expect(lines.some((line) => line.includes("\u001b[2midle\u001b[22m"))).toBe(
      true,
    );
  });
});

describe("renderMetrics of the send-backs", () => {
  // 見出しから、次の節の見出しの前の空行までの行。字下げは除く。
  function sendBackBlock(): string[] {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);
    return lines
      .slice(
        lines.indexOf("差し戻し"),
        lines.indexOf("モデルごとの呼び出し") - 1,
      )
      .map((line) => line.trimStart());
  }

  test("counts the redos of each gate with the arrivals at the gate", () => {
    expect(sendBackBlock().slice(0, 5)).toEqual([
      "差し戻し",
      "文書のやり直し   件数  門に着いた回数",
      "要件の門 → 要件     2               5",
      "設計の門 → 設計     1               3",
      "設計の門 → 要件     0               3",
    ]);
  });

  test("counts the change requests by kind and the retries by close reason", () => {
    expect(sendBackBlock().slice(6)).toEqual([
      "PR の確認待ちから                 件数  確認待ちになった PR",
      "修正依頼                             3                    4",
      "・画面と端末で打った依頼             2",
      "・衝突の解消                         0",
      "・衝突の解消（ファクトリー）         1",
      "・CI の修正（ファクトリー）          0",
      "・差分のコメント                     1",
      "・レビューの本文                     0",
      "・会話のコメント                     0",
      "・レビューの指摘（ファクトリー）     0",
      "・MCP からの依頼                     0",
      "・衝突の解消（MCP）                  0",
      "PR を閉じてやり直し                  1                    4",
      "・意図違い                           0",
      "・方針違い                           1",
      "・不具合                             0",
      "・大きすぎる                         0",
      "・その他                             0",
      "・まだ選んでいない                   0",
    ]);
  });

  test("dims a kind row with no send-backs and keeps a counted one plain", () => {
    const colored = { ...PLAIN, style: createStyle(true) };
    const lines = renderMetrics(metrics(), PERIOD, colored);

    expect(
      lines.some((line) =>
        line.startsWith("  \u001b[2m・衝突の解消\u001b[22m"),
      ),
    ).toBe(true);
    expect(
      lines.some((line) => line.startsWith("  ・画面と端末で打った依頼")),
    ).toBe(true);
  });
});

describe("renderMetrics by the coverage of the audits", () => {
  const COVERAGE_TITLE = "監査の指摘";
  const NOTE = "「対象 PR」";

  test("lays out the findings of the audits by whether a review read for the aspect", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(blockOf(lines, COVERAGE_TITLE).map(cells)).toEqual([
      [
        "監査の指摘",
        "対象 PR",
        "指摘",
        "見落とし",
        "対象外 PR",
        "指摘",
        "不明",
      ],
      ["acceptance（受け入れる人）", "9", "1", "1", "0", "0", "0"],
      ["impact（今ある機能を守る人）", "8", "2", "1", "0", "0", "1"],
      ["design（設計した人）", "9", "0", "0", "0", "0", "0"],
      ["ui（使う人）", "5", "0", "0", "4", "0", "0"],
      ["security（攻撃する人）", "9", "0", "0", "0", "0", "0"],
      ["migration（切り替える人）", "9", "0", "0", "0", "0", "0"],
      ["interface（つなぐ相手）", "9", "0", "0", "0", "0", "0"],
      ["operation（運用する人）", "0", "0", "0", "0", "0", "0"],
    ]);
  });

  test("tells which columns are pull requests and which are findings", () => {
    const lines = renderMetrics(metrics(), PERIOD, PLAIN);

    expect(blockOf(lines, NOTE).slice(0, 3)).toEqual([
      "  「対象 PR」は監査した PR のうち、その観点をレビューで見た PR の数です。",
      "  「対象 PR」と「対象外 PR」に入らない PR は、見たか分からない PR です。",
      "  「指摘」「見落とし」「不明」は監査の指摘の数です。",
    ]);
  });

  test("stays in 80 columns with three-digit counts", () => {
    const { byAspect } = metrics();
    const widest = Math.max(
      ...blockOf(
        renderMetrics(
          metrics({
            byAspect: {
              ...byAspect,
              audits: {
                ...byAspect.audits,
                coverage: {
                  ...byAspect.audits.coverage,
                  impact: {
                    asked: { pullRequests: 999, findings: 999, missed: 999 },
                    notAsked: { pullRequests: 999, findings: 999 },
                    unknown: { pullRequests: 999, findings: 999 },
                  },
                },
              },
            },
          }),
          PERIOD,
          PLAIN,
        ),
        NOTE,
      ).map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });

  // `coverage` の欄を持たない古いサーバーの応答。
  test("asks for a restart in place of the table for the answer of a server without the numbers", () => {
    const old = metrics();
    Reflect.deleteProperty(old.byAspect.audits, "coverage");

    expect(blockOf(renderMetrics(old, PERIOD, PLAIN), COVERAGE_TITLE)).toEqual([
      "  監査の指摘",
      "  サーバーが古いバージョンのため、表示できません。サーバーを再起動してください。",
    ]);
  });
});

describe("renderMetrics by the aspect", () => {
  const tableOf = (byAspect?: Metrics["byAspect"]) =>
    sectionOf(
      renderMetrics(
        metrics(byAspect === undefined ? {} : { byAspect }),
        PERIOD,
        PLAIN,
      ),
      "観点",
    );

  test("lays out the reviews, the findings and the audits by the aspect as a table", () => {
    expect(tableOf().slice(4).map(cells)).toEqual([
      ["観点", "PR 前", "指摘", "MUST", "PR 後", "指摘", "MUST", "監査の指摘"],
      ["acceptance（受け入れる人）", "4", "3", "1", "3", "2", "0", "1"],
      ["impact（今ある機能を守る人）", "4", "2", "1", "3", "1", "1", "3"],
      ["design（設計した人）", "0", "0", "0", "0", "0", "0", "0"],
      ["ui（使う人）", "1", "1", "0", "0", "0", "0", "0"],
      ["security（攻撃する人）", "0", "0", "0", "0", "0", "0", "0"],
      ["migration（切り替える人）", "0", "0", "0", "0", "0", "0", "0"],
      ["interface（つなぐ相手）", "0", "0", "0", "0", "0", "0", "0"],
      ["operation（運用する人）", "0", "0", "0", "0", "0", "0", "0"],
      ["どれにも当たらない", "2"],
      ["記録なし", "2", "5", "2", "1", "10", "0", "7"],
    ]);
  });

  test("tells what the columns are, what was dropped and how many audits were counted", () => {
    expect(tableOf().slice(0, 4)).toEqual([
      "  「PR 前」と「PR 後」は、その観点を見させたレビューの数です。",
      "  まとめ役が確認したレビューは3件で、落とした指摘は3件です。",
      "  - impactが1件、uiが2件",
      "  数えた監査は9件です。",
    ]);
  });

  // すべての観点で、同じ数を落とした数字。
  const droppedOf = (each: number): Metrics["byAspect"]["dropped"] => ({
    count: 999,
    findings: {
      acceptance: each,
      impact: each,
      design: each,
      ui: each,
      security: each,
      migration: each,
      interface: each,
      operation: each,
      unrecorded: each,
    },
  });

  test("has no breakdown when nothing was dropped", () => {
    const { byAspect } = metrics();

    expect(tableOf({ ...byAspect, dropped: droppedOf(0) }).slice(1, 3)).toEqual(
      [
        "  まとめ役が確認したレビューは999件で、落とした指摘は0件です。",
        "  数えた監査は9件です。",
      ],
    );
  });

  test("breaks down what was dropped over several lines, naming no record in words", () => {
    const { byAspect } = metrics();

    expect(tableOf({ ...byAspect, dropped: droppedOf(1) }).slice(2, 5)).toEqual(
      [
        "  - acceptanceが1件、impactが1件、designが1件",
        "  - uiが1件、securityが1件、migrationが1件",
        "  - interfaceが1件、operationが1件、記録なしが1件",
      ],
    );
  });

  test("stays in 80 columns with three-digit counts", () => {
    const { byAspect } = metrics();
    const counts = { reviews: 999, findings: 999, must: 999 };
    const widest = Math.max(
      ...tableOf({
        ...byAspect,
        prePrReviews: { ...byAspect.prePrReviews, impact: counts },
        dropped: droppedOf(999),
        reviews: { ...byAspect.reviews, impact: counts },
      }).map((line) => displayWidth(line)),
    );

    expect(widest).toBeLessThanOrEqual(80);
  });
});

describe("renderMetrics of the failures", () => {
  const SINCE = "2026-12-04T03:00:00.000Z";

  // 「失敗」の見出しから、次の節の手前まで。
  function failuresOf(
    overrides: Partial<Metrics>,
    env: RenderEnv = PLAIN,
  ): string[] {
    const lines = renderMetrics(metrics(overrides), PERIOD, env);
    const at = (title: string) => lines.indexOf(env.style.bold(title));
    return lines.slice(at("失敗") + 1, at("流れ") - 1);
  }

  const LONG_KIND = Array(3)
    .fill("DrizzleQueryError SQLITE_BUSY")
    .join(", caused by ");
  const LONG_ROWS: Partial<Metrics> = {
    stopReasons: {
      counts: stopReasonCounts({ review_state_unsafe: 1 }),
      awaitedInputCount: 0,
      items: [],
    },
    internalErrorGroups: {
      rows: [{ source: "agent_github", kind: LONG_KIND, count: 1 }],
      others: null,
    },
  };

  test("lists the numbers, the reasons and the sources of the errors", () => {
    expect(
      failuresOf({
        stoppedRuns: { numerator: 4, denominator: 9 },
        internalErrors: { count: 14, recording: "partial", since: SINCE },
        unexpectedStops: { count: null, recording: "none", since: SINCE },
        stopReasons: {
          counts: stopReasonCounts({ checks_failed: 3, unrecorded: 1 }),
          awaitedInputCount: 2,
          items: [],
        },
        internalErrorGroups: {
          rows: [
            { source: "github", kind: "gh_network", count: 10 },
            { source: "api", kind: "other", count: 3 },
          ],
          others: { kinds: 1, count: 1 },
        },
      }),
    ).toEqual([
      "  作業の失敗か停止         4件",
      "  内部エラー              14件以上（12月4日からの記録）",
      "  予期しない停止    記録なし",
      "",
      "  作業の失敗か停止の理由        件数",
      "  検証が通りませんでした         3件",
      "  理由の記録なし                 1件",
      "  このうち入力待ちになった実行   2件",
      "",
      "  内部エラーの場所と種類  件数",
      "  GitHub: gh_network      10件",
      "  API: その他の種類        3件",
      "  その他（1種類）          1件",
    ]);
  });

  test("says there was nothing instead of an empty table", () => {
    expect(
      failuresOf({
        stoppedRuns: { numerator: 0, denominator: 0 },
        stopReasons: {
          counts: stopReasonCounts(),
          awaitedInputCount: 0,
          items: [],
        },
      }).slice(4),
    ).toEqual([
      "  作業の失敗か停止の理由",
      "  この期間に作業の失敗か停止はありません。",
      "",
      "  内部エラーの場所と種類",
      "  この期間に内部エラーはありません。",
    ]);
  });

  test("folds long reasons and kinds to fit in a terminal of 80 columns", () => {
    const lines = failuresOf(LONG_ROWS, { ...PLAIN, width: 80 });

    expect(
      Math.max(...lines.map((line) => displayWidth(line))),
    ).toBeLessThanOrEqual(80);
  });

  test("keeps a long kind and its count on one line outside a terminal", () => {
    expect(
      failuresOf(LONG_ROWS).filter((line) => line.includes("SQLITE_BUSY")),
    ).toEqual([`  エージェント向けの GitHub の読み取り: ${LONG_KIND}   1件`]);
  });

  test("dims a number without a record when colors are on", () => {
    const style = createStyle(true);

    const lines = failuresOf(
      { unexpectedStops: { count: null, recording: "none", since: SINCE } },
      { ...PLAIN, style },
    );

    expect(lines.some((line) => line.endsWith(style.dim("記録なし")))).toBe(
      true,
    );
  });

  test("dims the row of the awaited input when no run awaited it", () => {
    const style = createStyle(true);

    const lines = failuresOf(LONG_ROWS, { ...PLAIN, style });

    expect(lines.some((line) => line.endsWith(style.dim("0件")))).toBe(true);
  });
});
