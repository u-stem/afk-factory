import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatsSkeleton } from "@/client/features/stats/components/stats-skeleton";
import type { StatsTab } from "@/client/features/stats/lib/stats-tabs";

function render(tab: StatsTab, by: "day" | "week" = "day"): string {
  return renderToStaticMarkup(<StatsSkeleton tab={tab} by={by} />);
}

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
    expect(render("costs").replaceAll(/<[^>]*>/g, "")).toStartWith(
      "費用の合計マージ1件あたりの費用",
    );
  });

  test("names the chart after the buckets", () => {
    expect(headings(render("costs", "week"))).toEqual(["週ごとの推移"]);
  });

  test("shows the boxes of the other tabs on the overview only", () => {
    expect(headings(render("overview"))).toEqual([
      "日ごとの推移",
      "品質",
      "費用",
      "失敗",
    ]);
  });
});
