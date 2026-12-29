import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { REST_FILL } from "@/client/features/stats/components/chart-fills";
import { FailureSections } from "@/client/features/stats/components/failure-sections";
import {
  emptyMetrics,
  metrics,
} from "@/client/features/stats/lib/metrics.test-support";
import type { Metrics } from "@/shared/api-types";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

const NOW = new Date("2026-12-25T03:00:00.000Z");

const STOPPED = metrics({
  stoppedRuns: { numerator: 1, denominator: 9 },
  stopReasons: {
    counts: stopReasonCounts({ checks_failed: 1 }),
    awaitedInputCount: 0,
  },
});

function render(source: Metrics = STOPPED): string {
  return renderToStaticMarkup(<FailureSections metrics={source} now={NOW} />);
}

function textOf(source: Metrics): string {
  return render(source).replaceAll(/<[^>]*>/g, "");
}

describe("FailureSections", () => {
  test("puts the reasons first, then what was fixed, the times and the errors", () => {
    expect(
      [...render().matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((one) => one[1]),
    ).toEqual([
      "なぜ止まったか",
      "PR の後に何を直したか",
      "マージまでの時間（中央値）",
      "内部エラーの場所と種類",
    ]);
  });

  test("lists the reasons in a box", () => {
    expect(textOf(STOPPED)).toContain("検証が通りませんでした1件");
  });

  test.each([
    "この期間に止まった実行はありません。",
    "この期間に始めた修正はありません。",
    "この期間に内部エラーはありません。",
  ])("says why a box has no rows (%s)", (text) => {
    expect(textOf(emptyMetrics())).toContain(text);
  });

  test("fills the bar of the folded errors with grey", () => {
    const folded = metrics({
      internalErrorGroups: { rows: [], others: { kinds: 2, count: 2 } },
    });
    expect(render(folded)).toContain(REST_FILL);
  });
});
