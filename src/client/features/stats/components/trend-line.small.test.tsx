import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { TrendLine } from "@/client/features/stats/components/trend-line";
import { metricsBucket } from "@/client/features/stats/lib/metrics.test-support";
import { trendModel } from "@/client/features/stats/lib/stats-chart";

function render(costs: readonly (number | null)[], selected?: number): string {
  const model = trendModel(
    {
      by: "day",
      buckets: costs.map((cost, index) =>
        metricsBucket(`2026-12-0${index + 1}`, `2026-12-0${index + 1}`, {
          costUsdPerMerge: cost,
        }),
      ),
    },
    "2026-12-13",
    "costUsdPerMerge",
  );
  if (model.form !== "line") throw new Error("Expected a line");
  return renderToStaticMarkup(<TrendLine model={model} selected={selected} />);
}

describe("TrendLine", () => {
  test("stretches the svg over the plot without keeping its aspect ratio", () => {
    expect(render([1, 2])).toContain(
      '<svg viewBox="0 0 100 100" preserveAspectRatio="none"',
    );
  });

  test("keeps the thickness of the stroke when the svg is stretched", () => {
    expect(render([1, 2])).toContain('vector-effect="non-scaling-stroke"');
  });

  test("draws the line in the accent colour", () => {
    expect(render([1, 2])).toContain('class="stroke-primary"');
  });

  test("fills under the line softly", () => {
    expect(render([1, 2])).toContain('class="fill-primary/15"');
  });

  test("closes the fill down to the bottom edge", () => {
    expect(render([2, 4])).toContain('d="M 25 100 L 25 50 L 75 0 L 75 100 Z"');
  });

  test("draws a marker for each bucket that has a value", () => {
    expect(render([1, null, 3]).match(/size-\[5px\]/g)).toHaveLength(2);
  });

  test("puts the marker as html so that the svg does not stretch it", () => {
    expect(render([2, 4])).toContain(
      '<span class="absolute -translate-1/2 rounded-full bg-primary size-[5px]" style="left:25%;top:50%">',
    );
  });

  test("splits the line at a gap into two paths", () => {
    expect(
      render([1, 2, null, 3, 4]).match(/class="stroke-primary"/g),
    ).toHaveLength(2);
  });

  test("draws a lone point as a marker without a path", () => {
    const html = render([null, 2, null]);
    expect([
      html.includes("<path"),
      html.match(/size-\[5px\]/g)?.length,
    ]).toEqual([false, 1]);
  });

  test("draws nothing but the svg when every bucket lacks a value", () => {
    expect(render([null, null])).not.toContain("rounded-full");
  });

  test("draws no guide line when nothing is selected", () => {
    expect(render([1, 2])).not.toContain("w-px");
  });

  test("draws the guide line through the middle of the selected slot", () => {
    expect(render([1, 2, 3, 4], 1)).toContain('style="left:37.5%"');
  });

  test("draws the guide line for a selected bucket without a value", () => {
    expect(render([1, null], 1)).toContain("w-px");
  });

  test("makes the selected marker larger with a ring in the background colour", () => {
    expect(render([1, 2], 1)).toContain("size-[7px] ring-2 ring-background");
  });

  test("keeps the other markers small", () => {
    expect(render([1, 2], 1).match(/size-\[5px\]/g)).toHaveLength(1);
  });

  test("does not take the pointer", () => {
    expect(render([1, 2])).toContain(
      '<div aria-hidden="true" class="pointer-events-none absolute inset-0">',
    );
  });
});
