import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { StatsLayout } from "@/client/features/stats/components/stats-layout";
import type {
  DetailColumns,
  StatTile,
} from "@/client/features/stats/lib/stats-view";

const TILES: readonly StatTile[] = [
  {
    id: "stoppedRuns",
    label: "止まった実行",
    value: [{ text: "34", kind: "amount" }],
    detail: undefined,
    sparkline: undefined,
  },
];

const DETAILS: DetailColumns = [
  [{ id: "g", title: "流れ", rows: [{ id: "r", label: "名前", value: "1" }] }],
];

function render(details: DetailColumns = DETAILS): string {
  return renderToStaticMarkup(
    <StatsLayout
      tiles={TILES}
      selected="stoppedRuns"
      onSelect={() => undefined}
      chartTitle="日ごとの推移"
      chart={<p>グラフ</p>}
      details={details}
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

  test("puts the chart before the details", () => {
    const html = render();
    expect(html.indexOf("グラフ")).toBeLessThan(html.indexOf(">流れ</h2>"));
  });

  test("names each group of the details as a section", () => {
    expect(render()).toContain(">流れ</h2>");
  });

  test("puts what the tab adds after the details", () => {
    const html = render();
    expect(html.indexOf(">流れ</h2>")).toBeLessThan(html.indexOf("要点"));
  });

  test("draws no place for the details of a tab without them", () => {
    expect(render([])).toContain("</section><p>要点</p>");
  });

  test("does not give the details a heading of their own", () => {
    expect(render()).not.toContain(">明細</h2>");
  });
});
