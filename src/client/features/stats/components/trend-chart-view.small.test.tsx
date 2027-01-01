import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  type ChartHandlers,
  TrendChartView,
} from "@/client/features/stats/components/trend-chart-view";
import {
  bucket,
  metricsBucket,
  reviewMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import {
  type TrendMetricId,
  trendModel,
} from "@/client/features/stats/lib/stats-chart";
import type { MetricsSeries } from "@/shared/api-types";

const SERIES: MetricsSeries = {
  by: "day",
  buckets: [
    bucket("2026-12-11", "2026-12-11", 0, 0),
    bucket("2026-12-12", "2026-12-12", 3, 2),
    bucket("2026-12-13", "2026-12-13", 1, 0),
  ],
};

const NONE: MetricsSeries = {
  by: "day",
  buckets: [bucket("2026-12-13", "2026-12-13", 0, 0)],
};

const LONG: MetricsSeries = {
  by: "day",
  buckets: Array.from({ length: 8 }, (_, index) =>
    bucket(`2026-12-0${index + 1}`, `2026-12-0${index + 1}`, 1, 1),
  ),
};

const NOOP: ChartHandlers = {
  onPointerMove: () => undefined,
  onPointerDown: () => undefined,
  onPointerLeave: () => undefined,
  onKeyDown: () => undefined,
  onBlur: () => undefined,
};

const TREND_EMPTY_TEXT = "この期間に終わった PR はありません。";

function render(
  series: MetricsSeries,
  selected?: number,
  metric: TrendMetricId = "mergedUntouched",
): string {
  return renderToStaticMarkup(
    <TrendChartView
      model={trendModel(series, "2026-12-13", metric)}
      selected={selected}
      handlers={NOOP}
    />,
  );
}

// 文節の切れ目の印を除いた、読む文字。
function textOf(html: string): string {
  return html.replaceAll(/<[^>]+>/g, "");
}

describe("TrendChartView of bars", () => {
  test("breaks the sentence of an empty chart only between phrases", () => {
    expect(render(NONE)).toContain("[word-break:keep-all]");
  });

  test("draws a bar for each bucket that has a pull request", () => {
    expect(render(SERIES).match(/rounded-t-\[3px\]/g)?.length).toBe(2);
  });

  test("sizes a bar against the top of the axis", () => {
    expect(render(SERIES)).toContain("height:75%");
  });

  test("writes the top, the middle and zero of the axis", () => {
    expect(render(SERIES)).toContain(">4</span>");
  });

  test("starts the axis numbers at the left edge of the column", () => {
    expect(render(SERIES)).toContain(
      'class="absolute top-0 left-0 -translate-y-1/2"',
    );
  });

  test("draws a dashed line at the middle too", () => {
    expect(render(SERIES)).toContain(
      "absolute inset-x-0 top-1/2 border-t border-dashed",
    );
  });

  test("caps the width of a bar so that few bars do not become slabs", () => {
    expect(render(SERIES)).toContain("w-[76%] max-w-8");
  });

  test("labels every day under its slot for a short series", () => {
    expect(render(SERIES)).toContain(">12月11日</span><span");
  });

  test("labels only the first and the last day under a long series", () => {
    expect(render(LONG)).toContain("<span>12月1日</span><span>12月8日</span>");
  });

  test("explains the two tones in a legend", () => {
    expect(render(SERIES)).toContain("その他の終わった PR");
  });

  test("shows the legend of bars", () => {
    expect(render(SERIES)).not.toContain("invisible");
  });

  test("hides the drawing from assistive technology", () => {
    expect(render(SERIES)).toContain(
      'aria-hidden="true" class="absolute inset-x-0 top-0',
    );
  });

  test("gives the same numbers in a table that is not drawn", () => {
    expect(render(SERIES)).toContain(
      '<th scope="row">12月12日</th><td>3</td><td>2</td>',
    );
  });

  test("names the columns of the table", () => {
    expect(render(SERIES)).toContain(
      '<th scope="col">期間</th><th scope="col">終わった PR</th><th scope="col">人の手を入れずにマージ</th>',
    );
  });

  test("hides the table through a block wrapper", () => {
    expect(render(SERIES)).toContain('<div class="sr-only"><table>');
  });

  test("does not give the hiding class to the table itself", () => {
    expect(render(SERIES)).not.toContain('<table class="sr-only"');
  });

  test("anchors the hidden table inside the chart", () => {
    expect(render(SERIES)).toContain('<figure class="relative pt-4">');
  });

  test("leaves out the untouched part of a bar that has none", () => {
    const html = render({
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 2, 0)],
    });
    expect(html.match(/flex:[\d.]+ 1 0%/g)?.length).toBe(1);
  });

  test("leaves out the other part of a bar that has none", () => {
    const html = render({
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 2, 2)],
    });
    expect(html.match(/flex:[\d.]+ 1 0%/g)?.length).toBe(1);
  });

  test("draws both parts of a mixed bar", () => {
    expect(render(SERIES).match(/flex:[\d.]+ 1 0%/g)?.length).toBe(3);
  });

  test("makes the plot one tab stop with a name", () => {
    expect(render(SERIES)).toContain(
      'role="group" tabindex="0" aria-label="棒グラフ。左右の矢印キーで区切りを選べます。"',
    );
  });

  test("keeps the width of the axis column the same as for a line", () => {
    expect(render(SERIES)).toContain("grid-cols-[3rem_minmax(0,1fr)]");
  });

  test("marks the slot of the selected bucket", () => {
    expect(render(SERIES, 1).match(/bg-muted-foreground\/10/g)?.length).toBe(1);
  });

  test("marks no slot when nothing is selected", () => {
    expect(render(SERIES)).not.toContain("bg-muted-foreground/10");
  });

  test("draws no guide line for a bar", () => {
    expect(render(SERIES, 1)).not.toContain("w-px");
  });

  test("says so instead of drawing bars when nothing ended", () => {
    expect(textOf(render(NONE))).toContain(TREND_EMPTY_TEXT);
  });

  test("lays a background under the sentence so that the dashed line does not cross it", () => {
    expect(render(NONE)).toContain('<span class="bg-background px-2 ');
  });

  test("leaves out the table when nothing ended", () => {
    expect(render(NONE)).not.toContain("<table");
  });

  test("keeps the height of the plot when nothing ended", () => {
    expect(render(NONE)).toContain("h-40");
  });

  test("makes the legend invisible but keeps its height when nothing ended", () => {
    expect(render(NONE)).toContain("invisible");
  });

  test("takes the plot out of the tab order when nothing ended", () => {
    expect(render(NONE)).not.toContain("tabindex");
  });
});

describe("TrendChartView and the selected bucket", () => {
  test("keeps an empty line for assistive technology when nothing is selected", () => {
    expect(render(SERIES)).toContain(
      '<p aria-live="polite" class="sr-only"></p>',
    );
  });

  test("says the numbers of the selected bucket in the line for assistive technology", () => {
    expect(render(SERIES, 1)).toContain(
      '<p aria-live="polite" class="sr-only">12月12日、終わった PR 3、人の手を入れずにマージ 2</p>',
    );
  });

  test("shows no tooltip when nothing is selected", () => {
    expect(render(SERIES)).not.toContain(
      "pointer-events-none absolute top-0 z-10",
    );
  });

  test("shows one tooltip for the selected bucket", () => {
    expect(
      render(SERIES, 1).match(/pointer-events-none absolute top-0 z-10/g),
    ).toHaveLength(1);
  });

  test("puts the tooltip of a bucket in the right half on its left", () => {
    expect(render(SERIES, 2)).toContain("right:calc(33.33% + 6px)");
  });

  test("puts the tooltip of a bucket in the left half on its right", () => {
    expect(render(SERIES, 0)).toContain("left:calc(33.33% + 6px)");
  });
});

const REVIEWS: MetricsSeries = {
  by: "day",
  buckets: [
    metricsBucket("2026-12-12", "2026-12-12"),
    metricsBucket("2026-12-13", "2026-12-13", {
      reviews: reviewMetrics({ withMust: { numerator: 1, denominator: 3 } }),
    }),
  ],
};

describe("TrendChartView of the reviews", () => {
  test("draws a bar only for a bucket that has a review", () => {
    expect(
      render(REVIEWS, undefined, "withMust").match(/rounded-t-\[3px\]/g)
        ?.length,
    ).toBe(1);
  });

  test("explains the two tones with the names of the reviews", () => {
    expect(render(REVIEWS, undefined, "withMust")).toContain(
      "MUST のあるレビュー</li>",
    );
  });

  test("names the rest of the reviews in the legend", () => {
    expect(render(REVIEWS, undefined, "withMust")).toContain(
      "MUST のないレビュー</li>",
    );
  });

  test("gives the same numbers in a table that is not drawn", () => {
    expect(render(REVIEWS, undefined, "withMust")).toContain(
      '<th scope="row">12月13日</th><td>3</td><td>1</td>',
    );
  });

  test("names the table after the reviews", () => {
    expect(render(REVIEWS, undefined, "withMust")).toContain(
      "<caption>区切りごとの指摘を数えたレビューの数</caption>",
    );
  });

  test("says so instead of drawing bars when there was no review", () => {
    expect(textOf(render(SERIES, undefined, "withMust"))).toContain(
      "この期間に指摘を数えたレビューはありません。",
    );
  });
});

const COSTS: MetricsSeries = {
  by: "day",
  buckets: [
    metricsBucket("2026-12-11", "2026-12-11", {
      costUsdPerMerge: 1,
      mergedCount: 2,
    }),
    metricsBucket("2026-12-12", "2026-12-12", { costUsdPerMerge: null }),
    metricsBucket("2026-12-13", "2026-12-13", {
      costUsdPerMerge: 3,
      mergedCount: 1,
    }),
  ],
};

describe("TrendChartView of a line", () => {
  test("names the plot as a line chart", () => {
    expect(render(COSTS, undefined, "costUsdPerMerge")).toContain(
      'aria-label="折れ線グラフ。左右の矢印キーで区切りを選べます。"',
    );
  });

  test("writes the axis in dollars", () => {
    expect(render(COSTS, undefined, "costUsdPerMerge")).toContain(">$4</span>");
  });

  test("keeps the width of the axis column the same as for bars", () => {
    expect(render(COSTS, undefined, "costUsdPerMerge")).toContain(
      "grid-cols-[3rem_minmax(0,1fr)]",
    );
  });

  test("draws no bar", () => {
    expect(render(COSTS, undefined, "costUsdPerMerge")).not.toContain(
      "rounded-t-[3px]",
    );
  });

  test("makes the legend invisible but keeps its height", () => {
    expect(render(COSTS, undefined, "costUsdPerMerge")).toContain(
      'class="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-note text-muted-foreground invisible"',
    );
  });

  test("leaves a space in the invisible legend so that it keeps its height", () => {
    expect(render(COSTS, undefined, "costUsdPerMerge")).toContain(
      "<li>\u00a0</li>",
    );
  });

  test("lays no ground under the slot of the selected bucket", () => {
    expect(render(COSTS, 0, "costUsdPerMerge")).not.toContain(
      "flex h-full min-w-0 flex-1 items-end justify-center rounded-sm bg-muted-foreground/10",
    );
  });

  test("gives the cost and the merges in the table that is not drawn", () => {
    expect(render(COSTS, undefined, "costUsdPerMerge")).toContain(
      '<th scope="row">12月11日</th><td>$1.00</td><td>2件</td>',
    );
  });

  test("gives a dash in the table for a bucket without a cost", () => {
    expect(render(COSTS, undefined, "costUsdPerMerge")).toContain(
      '<th scope="row">12月12日</th><td>—</td><td>0件</td>',
    );
  });

  test("says the cost of the selected bucket in the line for assistive technology", () => {
    expect(render(COSTS, 0, "costUsdPerMerge")).toContain(
      '<p aria-live="polite" class="sr-only">12月11日、マージ1件あたりの費用 $1.00、マージ 2件</p>',
    );
  });

  test("keeps a bucket without a cost selectable with a dash", () => {
    expect(render(COSTS, 1, "costUsdPerMerge")).toContain(
      '<dd class="shrink-0 whitespace-nowrap tabular-nums">—</dd>',
    );
  });

  test("says that nothing could be given when every bucket lacks a value", () => {
    expect(
      textOf(
        render(
          { by: "day", buckets: [metricsBucket("2026-12-13", "2026-12-13")] },
          undefined,
          "costUsdPerMerge",
        ),
      ),
    ).toContain("この期間にマージした PR はありません。");
  });
});

describe("TrendChartView of bars in one color", () => {
  const ERRORS: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-12", "2026-12-12", {
        internalErrors: { count: null, recording: "none", since: null },
      }),
      metricsBucket("2026-12-13", "2026-12-13", {
        internalErrors: { count: 3, recording: "full", since: null },
      }),
    ],
  };

  test("draws no bar for the bucket without a record", () => {
    expect(
      render(ERRORS, undefined, "internalErrors").match(/rounded-t-\[3px\]/g)
        ?.length,
    ).toBe(1);
  });

  test("fills the whole bar of a cost below one dollar", () => {
    const cents: MetricsSeries = {
      by: "day",
      buckets: [
        metricsBucket("2026-12-13", "2026-12-13", {
          spending: {
            totalUsd: 0.3,
            byWork: {
              implementation: 0.3,
              review: 0,
              investigation: 0,
              audit: 0,
            },
          },
        }),
      ],
    };

    expect(render(cents, undefined, "totalCost")).toContain(
      'style="flex:1 1 0%"',
    );
  });

  test("keeps the height of the legend without showing it", () => {
    expect(render(ERRORS, undefined, "internalErrors")).toContain(
      'invisible"><li>\u00a0</li></ul>',
    );
  });

  test("writes in the table that the bucket has no record", () => {
    expect(render(ERRORS, undefined, "internalErrors")).toContain(
      "<td>記録なし</td>",
    );
  });
});
