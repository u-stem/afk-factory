import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { REST_FILL } from "@/client/features/stats/components/chart-fills";
import { FailureSections } from "@/client/features/stats/components/failure-sections";
import type { StopReasonRow } from "@/client/features/stats/lib/failure-breakdown";
import {
  emptyMetrics,
  metrics,
} from "@/client/features/stats/lib/metrics.test-support";
import type { StatsScope } from "@/client/features/stats/lib/stats-scope";
import type { Metrics } from "@/shared/api-types";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

const STOPPED = metrics({
  stoppedRuns: { numerator: 1, denominator: 9 },
  stopReasons: {
    counts: stopReasonCounts({ checks_failed: 1 }),
    awaitedInputCount: 0,
    items: [],
  },
});

// 本物の行はリンクを持ち、ルーターの外では描けないので、代わりに名前と値だけを出す。
function PlainRows({ rows }: { rows: readonly StopReasonRow[] }) {
  return rows.map(({ id, label, value }) => (
    <p key={id}>
      {label}
      {value}
    </p>
  ));
}

function render(source: Metrics = STOPPED, scope: StatsScope = {}): string {
  return renderToStaticMarkup(
    <FailureSections
      metrics={source}
      scope={scope}
      now={new Date("2027-01-02T03:00:00.000Z")}
      ReasonRows={PlainRows}
    />,
  );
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

  test("tells that the errors count the whole factory while narrowed", () => {
    const html = render(STOPPED, { repository: "a/b" });
    expect(html).toContain("内部エラーの場所と種類（ファクトリー全体）");
    expect(html.match(/ファクトリー全体/g)).toHaveLength(1);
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
