import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatsLayout } from "@/client/features/stats/components/stats-layout";
import type { StatTile } from "@/client/features/stats/lib/stats-view";

const TILES: readonly StatTile[] = [
  {
    id: "stoppedRuns",
    label: "止まった実行",
    value: [{ text: "34", kind: "amount" }],
    detail: undefined,
    sparkline: undefined,
  },
];

function render(): string {
  return renderToStaticMarkup(
    <StatsLayout
      tiles={TILES}
      selected="stoppedRuns"
      onSelect={() => undefined}
      chartTitle="日ごとの推移"
      chart={<p>グラフ</p>}
    >
      <p>要点</p>
    </StatsLayout>,
  );
}

describe("StatsLayout", () => {
  test("starts with the headline numbers", () => {
    expect(render().startsWith('<div role="radiogroup"')).toBe(true);
  });

  test("puts the chart in a section named after the buckets", () => {
    expect(render()).toContain(">日ごとの推移</h2>");
  });

  test("draws the chart inside its section", () => {
    expect(render()).toContain("<p>グラフ</p>");
  });

  test("puts what the tab adds after the chart", () => {
    expect(render()).toEndWith("</section><p>要点</p>");
  });
});
