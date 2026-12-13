import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  TREND_EMPTY_TEXT,
  TrendChart,
} from "@/client/features/stats/components/trend-chart";
import { bucket } from "@/client/features/stats/lib/metrics.test-support";
import { chartModel } from "@/client/features/stats/lib/stats-chart";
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

function render(series: MetricsSeries): string {
  return renderToStaticMarkup(
    <TrendChart model={chartModel(series, "2026-12-13")} />,
  );
}

describe("TrendChart", () => {
  test("draws a bar for each bucket that has a pull request", () => {
    expect(render(SERIES).match(/rounded-t-\[3px\]/g)?.length).toBe(2);
  });

  test("sizes a bar against the top of the axis", () => {
    expect(render(SERIES)).toContain("height:75%");
  });

  test("writes the top of the axis and zero", () => {
    expect(render(SERIES)).toContain(">4</span>");
  });

  test("writes the first and the last day under the chart", () => {
    expect(render(SERIES)).toContain(
      "<span>12月11日</span><span>12月13日</span>",
    );
  });

  test("explains the two tones in a legend", () => {
    expect(render(SERIES)).toContain("そのほかの終わった PR");
  });

  test("hides the drawing from assistive technology", () => {
    expect(render(SERIES)).toContain(
      'aria-hidden="true" class="absolute inset-0 flex items-end"',
    );
  });

  test("gives the same numbers in a table that is not drawn", () => {
    expect(render(SERIES)).toContain(
      '<th scope="row">12月12日</th><td>3</td><td>2</td>',
    );
  });

  test("says so instead of drawing bars when nothing ended", () => {
    expect(render(NONE)).toContain(TREND_EMPTY_TEXT);
  });

  test("leaves out the table when nothing ended", () => {
    expect(render(NONE)).not.toContain("<table");
  });

  test("keeps the height of the plot when nothing ended", () => {
    expect(render(NONE)).toContain("h-40");
  });
});
