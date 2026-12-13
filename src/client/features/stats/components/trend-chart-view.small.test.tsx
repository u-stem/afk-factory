import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  type ChartHandlers,
  TrendChartView,
} from "@/client/features/stats/components/trend-chart-view";
import {
  bucket,
  reviewBucket,
} from "@/client/features/stats/lib/metrics.test-support";
import {
  type ChartKind,
  chartModel,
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
  kind: ChartKind = "pullRequests",
): string {
  return renderToStaticMarkup(
    <TrendChartView
      model={chartModel(series, "2026-12-13", kind)}
      selected={selected}
      handlers={NOOP}
    />,
  );
}

describe("TrendChartView", () => {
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
    expect(render(SERIES)).toContain("そのほかの終わった PR");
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
    expect(html.match(/flex:\d+ 1 0%/g)?.length).toBe(1);
  });

  test("leaves out the other part of a bar that has none", () => {
    const html = render({
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 2, 2)],
    });
    expect(html.match(/flex:\d+ 1 0%/g)?.length).toBe(1);
  });

  test("draws both parts of a mixed bar", () => {
    expect(render(SERIES).match(/flex:\d+ 1 0%/g)?.length).toBe(3);
  });

  test("makes the plot one tab stop with a name", () => {
    expect(render(SERIES)).toContain(
      'role="group" tabindex="0" aria-label="棒グラフ。左右の矢印キーで区切りを選べます。"',
    );
  });

  test("keeps the readout line empty when nothing is selected", () => {
    expect(render(SERIES)).toContain('aria-live="polite"');
  });

  test("keeps the height of the readout line when nothing is selected", () => {
    expect(render(SERIES)).toContain("min-h-10");
  });

  test("shows the date and the numbers of the selected bucket", () => {
    expect(render(SERIES, 1)).toContain(
      "終わった PR 3、うち人の手を入れずにマージ 2",
    );
  });

  test("shows nothing in the readout when nothing is selected", () => {
    expect(render(SERIES)).not.toContain("終わった PR 3、うち");
  });

  test("marks the slot of the selected bucket", () => {
    expect(render(SERIES, 1).match(/bg-muted-foreground\/10/g)?.length).toBe(1);
  });

  test("marks no slot when nothing is selected", () => {
    expect(render(SERIES)).not.toContain("bg-muted-foreground/10");
  });

  test("says so instead of drawing bars when nothing ended", () => {
    expect(render(NONE)).toContain(TREND_EMPTY_TEXT);
  });

  test("lays a background under the sentence so that the dashed line does not cross it", () => {
    expect(render(NONE)).toContain(
      `<span class="bg-background px-2">${TREND_EMPTY_TEXT}</span>`,
    );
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

  test("shows the legend when something ended", () => {
    expect(render(SERIES)).not.toContain("invisible");
  });

  test("takes the plot out of the tab order when nothing ended", () => {
    expect(render(NONE)).not.toContain("tabindex");
  });
});

const REVIEWS: MetricsSeries = {
  by: "day",
  buckets: [
    reviewBucket("2026-12-12", "2026-12-12", 0, 0),
    reviewBucket("2026-12-13", "2026-12-13", 3, 1),
  ],
};

describe("TrendChartView of the reviews", () => {
  test("draws a bar only for a bucket that has a review", () => {
    expect(
      render(REVIEWS, undefined, "reviews").match(/rounded-t-\[3px\]/g)?.length,
    ).toBe(1);
  });

  test("explains the two tones with the names of the reviews", () => {
    expect(render(REVIEWS, undefined, "reviews")).toContain(
      "コードを動かしたレビュー</li>",
    );
  });

  test("names the part that only reads in the legend", () => {
    expect(render(REVIEWS, undefined, "reviews")).toContain(
      "読むだけのレビュー</li>",
    );
  });

  test("shows the numbers of the selected bucket", () => {
    expect(render(REVIEWS, 1, "reviews")).toContain(
      "レビュー 3、うちコードを動かしたレビュー 1",
    );
  });

  test("gives the same numbers in a table that is not drawn", () => {
    expect(render(REVIEWS, undefined, "reviews")).toContain(
      '<th scope="row">12月13日</th><td>3</td><td>1</td>',
    );
  });

  test("names the table after the reviews", () => {
    expect(render(REVIEWS, undefined, "reviews")).toContain(
      "<caption>区切りごとのレビューの数</caption>",
    );
  });

  test("says so instead of drawing bars when there was no review", () => {
    expect(render(SERIES, undefined, "reviews")).toContain(
      "この期間にレビューはありません。",
    );
  });
});
