import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatsSkeleton } from "@/client/features/stats/components/stats-skeleton";
import type { TrendMetricId } from "@/client/features/stats/lib/stats-chart";
import type { StatsPeriod } from "@/client/features/stats/lib/stats-period";
import type { StatsScope } from "@/client/features/stats/lib/stats-scope";
import type { StatsTab } from "@/client/features/stats/lib/stats-tabs";

function render(
  tab: StatsTab,
  period: StatsPeriod = "4w",
  scope: StatsScope = {},
  chosen?: TrendMetricId,
): string {
  return renderToStaticMarkup(
    <StatsSkeleton
      tab={tab}
      condition={{ period, ...scope }}
      chosen={chosen}
    />,
  );
}

const textOf = (html: string) => html.replaceAll(/<[^>]*>/g, "");

// 節と箱の見出し。
function headings(html: string): string[] {
  return [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].flatMap(
    ([, text]) => text ?? [],
  );
}

describe("StatsSkeleton", () => {
  test("tells that the numbers are being read", () => {
    expect(render("overview")).toStartWith(
      '<div role="progressbar" aria-label="読み込み中">',
    );
  });

  test("shows the names of the numbers before the numbers are read", () => {
    // 名前は、折り返しの単位ごとに要素に分かれているので、つないで読む。
    expect(textOf(render("costs"))).toStartWith(
      "費用の合計マージ1件あたりの費用",
    );
  });

  test("names the chart after the buckets", () => {
    expect(headings(render("costs", "12w"))).toEqual(["週ごとの推移"]);
  });

  test("shows the boxes of the other tabs on the overview only", () => {
    expect(headings(render("overview"))).toEqual([
      "日ごとの推移",
      "品質",
      "費用",
      "失敗",
    ]);
  });

  test("shows the names of the rows in the boxes of the overview", () => {
    expect(textOf(render("overview"))).toEndWith(
      "失敗止まった実行内部エラー予期しない停止",
    );
  });

  test("names the numbers of the whole factory like the numbers that follow", () => {
    expect(textOf(render("overview", "4w", { repository: "a/b" }))).toEndWith(
      "失敗止まった実行内部エラー（ファクトリー全体）予期しない停止（ファクトリー全体）",
    );
  });

  test("titles the chart like the number that stays chosen", () => {
    const scope = { repository: "a/b" };
    expect([
      headings(render("failures", "4w", scope, "internalErrors")),
      headings(render("failures", "4w", scope)),
    ]).toEqual([["日ごとの推移（ファクトリー全体）"], ["日ごとの推移"]]);
  });

  test.each([
    ["7d", 7],
    ["4w", 28],
    ["12w", 12],
  ] as const)("draws a low bar for every bucket of %s", (period, count) => {
    expect(render("overview", period).match(/rounded-t-\[3px\]/g)).toHaveLength(
      count,
    );
  });

  test("marks every day below the chart only when there are a few days", () => {
    const marks = (html: string) => html.match(/h-2\.5 w-4 rounded-sm/g) ?? [];

    expect([
      marks(render("overview", "7d")).length,
      marks(render("overview", "4w")).length,
    ]).toEqual([7, 0]);
  });
});
